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
        COMPOSE_PROJECT_NAME = "ecommerce-${BUILD_NUMBER}"
        DOCKERHUB_NAMESPACE = 'abdalrhman1'
        AWS_REGION = 'eu-north-1'
        ECR_REGISTRY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com'
        ECR_REPOSITORY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com/payops'
        ECS_CLUSTER = 'payops-cluster'
    }

    stages {
        stage('Build environment setup') {
            steps {
                sh '''
                    set -eu
                    docker version
                    docker compose version
                    node --version
                    npm --version
                    curl --version
                    git --version
                    command -v timeout
                    test -f package.json
                    test -f docker-compose.yml
                    test -f setup-local.mjs
                '''
            }
        }

        stage('Generate local env') {
            steps {
                sh '''
                    set -eu
                    rm -f .env
                    node setup-local.mjs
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
                dir('services/gateway') {
                    sh 'npm ci'
                }
            }
        }

        stage('Unit tests') {
            steps {
                dir('services/gateway') {
                    sh 'npm test'
                }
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
                sh 'docker compose up -d --wait --wait-timeout 240'
            }
        }

        stage('Integration tests') {
            steps {
                sh '''
                    set -eu
                    docker compose exec -T commerce sh -c \
                        'TEST_APP_URL=http://web:3000 TEST_COMMERCE_URL=http://localhost:3000 node /app/scripts/compose-smoke.mjs'
                '''
            }
        }

        stage('Smoke tests') {
            steps {
                sh '''
                    set -eu

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:3000/health

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:3010/health
                '''
            }
        }

        stage('Push images to Docker Hub') {
            steps {
                withCredentials([usernamePassword(credentialsId: 'dockerhub', usernameVariable: 'DH_USER', passwordVariable: 'DH_TOKEN')]) {
                    sh '''
                        set -eu
                        set +x
                        echo "$DH_TOKEN" | docker login -u "$DH_USER" --password-stdin

                        for svc in identity gateway commerce web worker; do
                            LOCAL_IMG="${COMPOSE_PROJECT_NAME}-${svc}:latest"
                            IMG="${DOCKERHUB_NAMESPACE}/ecommerce-${svc}:${IMAGE_TAG}"
                            LATEST="${DOCKERHUB_NAMESPACE}/ecommerce-${svc}:latest"
                            docker tag "$LOCAL_IMG" "$IMG"
                            docker tag "$LOCAL_IMG" "$LATEST"

                            echo "Pushing ${IMG} and ${LATEST}..."
                            for attempt in 1 2 3; do
                                if docker push --quiet "$IMG" && docker push --quiet "$LATEST"; then
                                    break
                                fi
                                if [ "$attempt" -eq 3 ]; then
                                    echo "Failed to push ecommerce-${svc} after 3 attempts"
                                    exit 1
                                fi
                                echo "Retrying push for ecommerce-${svc} in 5s (attempt ${attempt}/3)..."
                                sleep 5
                            done
                        done
                    '''
                }
            }
        }
        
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

                                    for svc in web commerce identity gateway worker; do
                                        SRC="${COMPOSE_PROJECT_NAME}-${svc}:latest"
                                        DST="${ECR_REPOSITORY}:b2c-${svc}"
                                        DST_BUILD="${ECR_REPOSITORY}:b2c-${svc}-${IMAGE_TAG}"
                                        docker tag "$SRC" "$DST"
                                        docker tag "$SRC" "$DST_BUILD"

                                        echo "Pushing ${DST} and ${DST_BUILD}..."
                                        for attempt in 1 2 3; do
                                            if docker push --quiet "$DST" && docker push --quiet "$DST_BUILD"; then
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

                                for svc in b2c-web b2c-commerce b2c-identity b2c-gateway b2c-worker; do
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
                rm -f .env || true
                for svc in web commerce identity gateway worker; do
                    docker rmi \
                        "${COMPOSE_PROJECT_NAME}-${svc}:latest" \
                        "${ECR_REPOSITORY}:b2c-${svc}" \
                        "${ECR_REPOSITORY}:b2c-${svc}-${IMAGE_TAG}" 2>/dev/null || true
                done
                docker logout || true
                docker image prune -f --filter "until=24h" || true
            '''
        }
    }
}
