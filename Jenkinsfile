pipeline {
    agent any

    options {
        disableConcurrentBuilds()
        timeout(time: 30, unit: 'MINUTES')
        timestamps()
    }

    parameters {
        booleanParam(
            name: 'ENABLE_SONARQUBE',
            defaultValue: true,
            description: 'Run SonarQube analysis and quality gate'
        )
        booleanParam(
            name: 'DEPLOY_TO_AWS',
            defaultValue: false,
            description: 'Push tagged images to Amazon ECR and deploy to AWS ECS Fargate'
        )
    }

    environment {
        DOCKER_BUILDKIT = '1'
        IMAGE_TAG = "${BUILD_NUMBER}"
        COMPOSE_PROJECT_NAME = "ecommerce-${BUILD_NUMBER}"
        DOCKERHUB_NAMESPACE = 'abdalrhman1'
        SONAR_HOST_URL = 'http://sonarqube:9000'

        AWS_REGION = 'eu-north-1'
        ECR_REGISTRY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com'
        ECR_REPOSITORY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com/payops'
        ECS_CLUSTER = 'ecommerce-prod-cluster'
    }

    stages {
        stage('Setup & Compose Validation') {
            steps {
                sh '''
                    set -eu
                    docker version
                    docker compose version
                    node --version
                    npm --version
                    curl --version
                    git --version
                    test -f package.json
                    test -f docker-compose.yml
                    test -f setup-local.mjs
                    # setup-local.mjs throws if .env already exists in a reused Jenkins workspace
                    rm -f .env
                    node setup-local.mjs
                    docker compose config --quiet
                '''
            }
        }

        stage('Unit & Contract Tests') {
            steps {
                dir('services/gateway') {
                    sh '''
                        set -eu
                        npm ci
                        npm test
                    '''
                }
                sh 'node --test services/commerce/scripts/payops-b2b2c.test.mjs'
            }
        }

        stage('SonarQube & Quality Gate') {
            when {
                expression { return params.ENABLE_SONARQUBE != false }
            }
            steps {
                withCredentials([string(credentialsId: 'sonar-token', variable: 'SONAR_TOKEN')]) {
                    sh '''
                        set -eu
                        set +x
                        docker run --rm \
                            --network ci-net \
                            -v "${WORKSPACE}:/usr/src" \
                            -w /usr/src \
                            sonarsource/sonar-scanner-cli:latest \
                            -Dsonar.host.url="${SONAR_HOST_URL}" \
                            -Dsonar.login="${SONAR_TOKEN}" \
                            -Dsonar.working.directory=/tmp/.scannerwork \
                            -Dsonar.qualitygate.wait=true \
                            -Dsonar.qualitygate.timeout=300
                    '''
                }
            }
        }

        stage('Docker Build') {
            steps {
                sh 'docker compose build'
            }
        }

        stage('Start Stack & Health Checks') {
            steps {
                sh '''
                    set -eu
                    docker compose up -d --wait --wait-timeout 240 web commerce identity gateway worker

                    curl --fail --retry 20 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:3000/health

                    curl --fail --retry 20 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        http://127.0.0.1:3010/health
                '''
            }
        }

        stage('Integration & Smoke Tests') {
            steps {
                sh '''
                    set -eu
                    docker compose exec -T commerce sh -c \
                        'TEST_APP_URL=http://web:3000 TEST_COMMERCE_URL=http://localhost:3000 node /app/scripts/compose-smoke.mjs'
                '''
            }
        }

        stage('Push Tagged Images to Amazon ECR') {
            when {
                expression { return params.DEPLOY_TO_AWS == true }
            }
            steps {
                script {
                    try {
                        withAWS(credentials: 'aws-cd-credentials', region: "${AWS_REGION}") {
                            sh '''
                                set -eu
                                set +x
                                if ! command -v aws >/dev/null 2>&1 || ! aws sts get-caller-identity >/dev/null 2>&1; then
                                    echo "AWS CLI or credentials not configured; skipping Amazon ECR push."
                                    exit 0
                                fi

                                aws ecr get-login-password --region "${AWS_REGION}" | \
                                    docker login --username AWS --password-stdin "${ECR_REGISTRY}"

                                for svc in web commerce identity gateway; do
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
                        withAWS(credentials: 'aws-cd-credentials', region: "${AWS_REGION}") {
                            sh '''
                                set -eu
                                if ! command -v aws >/dev/null 2>&1 || ! aws sts get-caller-identity >/dev/null 2>&1; then
                                    echo "AWS CLI or credentials not configured; skipping AWS ECS Fargate deploy."
                                    exit 0
                                fi

                                for svc in b2c-web b2c-commerce b2c-identity b2c-gateway; do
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
            sh 'if [ -f .env ]; then docker compose logs --no-color --tail=200 || true; fi'
        }
        cleanup {
            sh '''
                docker compose down -v --remove-orphans || true
                rm -f .env || true
                for svc in web commerce identity gateway; do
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
