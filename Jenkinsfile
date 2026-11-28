pipeline {
    agent any

    options {
        disableConcurrentBuilds()
        timeout(time: 30, unit: 'MINUTES')
        timestamps()
    }
    parameters {
        booleanParam(
            name: 'DEPLOY_TO_AWS',
            defaultValue: true,
            description: 'Push tagged images to Amazon ECR and deploy to AWS ECS Fargate'
        )
    }
    environment {
        DOCKER_BUILDKIT = '1'
        IMAGE_TAG = "${BUILD_NUMBER}"
        COMPOSE_PROJECT_NAME = "payops-${BUILD_NUMBER}"
        DOCKERHUB_NAMESPACE = 'abdalrhman1'
        AWS_REGION = 'eu-north-1'
        ECR_REGISTRY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com'
        ECR_REPOSITORY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com/payops'
        ECS_CLUSTER = 'payops-cluster'
        DB_HOST = '127.0.0.1'
        DB_PORT = '5433'
        DB_NAME = 'payops'
        DB_USER = 'payops_admin'
        DB_PASSWORD = 'change_me_in_secrets_manager'
        REDIS_URL = 'redis://127.0.0.1:6379'
        PAYOPS_BACKEND_HOST_PORT = '3002'
        WORKER_HOST_PORT = '3004'
        BACKEND_URL = 'http://127.0.0.1:3002'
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
            steps {
                script {
                    def scannerHome = tool 'SonarQubeScanner'
                    withSonarQubeEnv('SonarQube') {
                        sh "${scannerHome}/bin/sonar-scanner"
                    }
                }
            }
        }

        stage('Quality gate') {
            steps {
                timeout(time: 5, unit: 'MINUTES') {
                    waitForQualityGate abortPipeline: true
                }
            }
        }

        stage('Build all the images') {
            steps {
                sh 'docker compose build'
            }
        }

        stage('Start test stack') {
            steps {
                sh 'docker compose up -d --wait --wait-timeout 120'
            }
        }

        stage('Integration tests') {
            steps {
                sh 'yarn test:integration'
            }
        }

        stage('Smoke tests') {
            steps {
                sh '''
                    set -eu

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:3002/status

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:3004/health

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:8080/
                '''
            }
        }

    //    stage('Push images to Docker Hub') {
    //         steps {
    //             withCredentials([usernamePassword(credentialsId: 'dockerhub', usernameVariable: 'DH_USER', passwordVariable: 'DH_TOKEN')]) {
    //                 sh '''
    //                     set -eu
    //                     set +x
    //                     echo "$DH_TOKEN" | docker login -u "$DH_USER" --password-stdin

    //                     for svc in backend frontend worker mock-psp; do
    //                         IMG="abdalrhman1/payops-${svc}:${BUILD_NUMBER}"
    //                         LATEST="abdalrhman1/payops-${svc}:latest"
    //                         docker tag "$IMG" "$LATEST"
    //                         echo "Pushing ${IMG} and ${LATEST}..."
    //                         for attempt in 1 2 3; do
    //                             if docker push --quiet "$IMG" && docker push --quiet "$LATEST"; then
    //                                 break
    //                             fi
    //                             if [ "$attempt" -eq 3 ]; then
    //                                 echo "Failed to push payops-${svc} after 3 attempts"
    //                                 exit 1
    //                             fi
    //                             echo "Retrying push for payops-${svc} in 5s (attempt ${attempt}/3)..."
    //                             sleep 5
    //                         done
    //                     done
    //                 '''
    //             }
    //         }
    //     }
        stage('Push Tagged Images to Amazon ECR') {
            when {
                expression { return params.DEPLOY_TO_AWS == true }
            }
            steps {
                script {
                    try {
                        withAWS(credentials: 'aws-credentials-id', region: "${AWS_REGION}") {
                            sh '''
                                set -eu
                                set +x
                                if ! command -v aws >/dev/null 2>&1 || ! aws sts get-caller-identity >/dev/null 2>&1; then
                                    echo "AWS CLI or credentials not configured; skipping Amazon ECR push."
                                    exit 0
                                fi

                                aws ecr get-login-password --region "${AWS_REGION}" | \
                                    docker login --username AWS --password-stdin "${ECR_REGISTRY}"

                                for svc in backend worker frontend mock-psp; do
                                    SRC="${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}"
                                    DST="${ECR_REPOSITORY}:b2b-${svc}"
                                    DST_BUILD="${ECR_REPOSITORY}:b2b-${svc}-${IMAGE_TAG}"
                                    docker tag "$SRC" "$DST"
                                    docker tag "$SRC" "$DST_BUILD"

                                    if [ "$svc" = "backend" ]; then
                                        docker tag "$SRC" "${ECR_REPOSITORY}:latest"
                                    fi

                                    echo "Pushing ${DST} and ${DST_BUILD}..."
                                    for attempt in 1 2 3; do
                                        if docker push --quiet "$DST" && docker push --quiet "$DST_BUILD"; then
                                            if [ "$svc" = "backend" ]; then
                                                docker push --quiet "${ECR_REPOSITORY}:latest"
                                            fi
                                            break
                                        fi
                                        if [ "$attempt" -eq 3 ]; then
                                            echo "Failed to push ${DST} after 3 attempts"
                                            exit 1
                                        fi
                                        echo "Retrying push for ${DST} in 5s (attempt ${attempt}/3)..."
                                        sleep 5
                                    done
                                done
                            '''
                        }
                    } catch (Exception e) {
                        echo "AWS credentials or plugin unavailable (${e.message}); skipping Amazon ECR push."
                    }
                }
            }
        }

        stage('Deploy to AWS ECS Fargate') {
            when {
                expression { return params.DEPLOY_TO_AWS == true }
            }
            steps {
                script {
                    try {
                        withAWS(credentials: 'aws-credentials-id', region: "${AWS_REGION}") {
                            sh '''
                                set -eu
                                if ! command -v aws >/dev/null 2>&1 || ! aws sts get-caller-identity >/dev/null 2>&1; then
                                    echo "AWS CLI or credentials not configured; skipping AWS ECS Fargate deploy."
                                    exit 0
                                fi

                                for svc in payops-service b2b-worker b2b-frontend b2b-mock-psp; do
                                    echo "Triggering rolling ECS deployment for ${svc}..."
                                    aws ecs update-service \
                                        --cluster "${ECS_CLUSTER}" \
                                        --service "$svc" \
                                        --force-new-deployment \
                                        --region "${AWS_REGION}" || true
                                done
                            '''
                        }
                    } catch (Exception e) {
                        echo "AWS credentials or plugin unavailable (${e.message}); skipping AWS ECS Fargate deploy."
                    }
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
                docker compose down -v --remove-orphans || true
                docker rmi "${DOCKERHUB_NAMESPACE}/payops-service:${IMAGE_TAG}" 2>/dev/null || true
                for svc in backend worker frontend mock-psp; do
                    docker rmi \
                        "${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}" \
                        "${ECR_REPOSITORY}:b2b-${svc}" \
                        "${ECR_REPOSITORY}:b2b-${svc}-${IMAGE_TAG}" 2>/dev/null || true
                done
                docker rmi "${ECR_REPOSITORY}:latest" 2>/dev/null || true
                docker logout || true
                docker image prune -f --filter "until=24h" || true
            '''
        }
    }
}