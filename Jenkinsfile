pipeline {
    agent any

    options {
        disableConcurrentBuilds()
        timeout(time: 45, unit: 'MINUTES')
        timestamps()
    }

    environment {
        DOCKER_BUILDKIT = '1'
        IMAGE_TAG = "${BUILD_NUMBER}"
        COMPOSE_PROJECT_NAME = "payops-${BUILD_NUMBER}"
        PAYOPS_ECOMMERCE_NETWORK = "payops-${BUILD_NUMBER}-ecommerce-backend"
        PAYOPS_NETWORK_CREATED = 'false'
        POSTGRES_HOST_PORT = '15432'
        MOCK_PSP_HOST_PORT = '14001'
        MOCK_PAYMO_HOST_PORT = '14002'
        BACKEND_HOST_PORT = '13000'
        WORKER_HOST_PORT = '13001'
        FRONTEND_HOST_PORT = '18083'
        DOCKERHUB_NAMESPACE = 'abdalrhman1'
    }

    stages {
        stage('Build environment setup') {
            steps {
                sh '''
                    set -eu
                    docker version
                    docker compose version
                    node --version
                    yarn --version
                    curl --version
                    git --version
                    command -v timeout
                    test -f package.json
                    test -f yarn.lock
                '''
            }
        }

        stage('Validate Compose') {
            steps {
                sh 'docker compose config --quiet'
            }
        }

        stage('Install dependencies') {
            steps {
                sh 'yarn install --frozen-lockfile'
            }
        }

        stage('Unit tests') {
            steps {
                sh 'yarn test:unit'
            }
        }

        stage('SonarQube Analysis') {
            when { branch 'main' }
            steps {
                script {
                    def scannerHome = tool 'SonarQubeScanner'
                    withSonarQubeEnv('SonarQube') {
                        sh "${scannerHome}/bin/sonar-scanner -Dsonar.nodejs.executable=/var/lib/jenkins/.sonar/js/node-runtime/node"
                    }
                }
            }
        }

        stage('Quality gate') {
            when { branch 'main' }
            steps {
                timeout(time: 5, unit: 'MINUTES') {
                    waitForQualityGate abortPipeline: true
                }
            }
        }

        stage('Build all images') {
            steps {
                sh '''
                    set -eu
                    docker compose build

                    for svc in backend frontend worker mock-psp; do
                        docker image inspect \
                            "${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}" \
                            >/dev/null
                    done
                '''
            }
        }

        stage('Prepare test network') {
            steps {
                script {
                    sh '''
                        set -eu

                        if docker network inspect "$PAYOPS_ECOMMERCE_NETWORK" >/dev/null 2>&1; then
                            echo "Refusing to reuse existing network: $PAYOPS_ECOMMERCE_NETWORK"
                            exit 1
                        fi

                        docker network create "$PAYOPS_ECOMMERCE_NETWORK"
                    '''

                    env.PAYOPS_NETWORK_CREATED = 'true'
                }
            }
        }

        stage('Start test stack') {
            steps {
                sh '''
                    set -eu
                    docker compose up -d --wait --wait-timeout 120
                    docker compose ps
                '''
            }
        }

        stage('Integration tests') {
            steps {
                sh '''
                    set -eu
                    PAYOPS_API_URL=http://127.0.0.1:13000 \
                        yarn test:integration
                '''
            }
        }

        stage('Smoke tests') {
            steps {
                sh '''
                    set -eu

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:13000/status

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:13001/health

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:18083/
                '''
            }
        }

        stage('Push images to Docker Hub') {
            when { branch 'main' }
            steps {
                withCredentials([
                    usernamePassword(
                        credentialsId: 'dockerhub',
                        usernameVariable: 'DH_USER',
                        passwordVariable: 'DH_TOKEN'
                    )
                ]) {
                    sh '''
                        set -eu
                        set +x

                        export DOCKER_CONFIG="$(mktemp -d)"
                        trap 'docker logout >/dev/null 2>&1 || true; rm -rf "$DOCKER_CONFIG"' EXIT

                        echo "$DH_TOKEN" | docker login \
                            --username "$DH_USER" --password-stdin

                        for svc in backend frontend worker mock-psp; do
                            IMG="${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}"
                            LATEST="${DOCKERHUB_NAMESPACE}/payops-${svc}:latest"

                            docker tag "$IMG" "$LATEST"

                            for tag in "$IMG" "$LATEST"; do
                                echo "Pushing $tag"
                                pushed=false

                                for attempt in 1 2 3; do
                                    if docker push "$tag"; then
                                        pushed=true
                                        break
                                    fi

                                    echo "Push attempt ${attempt} failed."
                                    sleep 5
                                done

                                if [ "$pushed" != true ]; then
                                    echo "Failed to push $tag"
                                    exit 1
                                fi
                            done
                        done
                    '''
                }
            }
        }
    }

    post {
        failure {
            sh 'docker compose logs --no-color --tail=200 || true'
        }

        cleanup {
            sh '''
                docker compose down --remove-orphans || true

                if [ "$PAYOPS_NETWORK_CREATED" = "true" ]; then
                    docker network rm "$PAYOPS_ECOMMERCE_NETWORK" || true
                fi
            '''
        }
    }
}
