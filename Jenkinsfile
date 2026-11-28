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
        COMPOSE_PROJECT_NAME = "payops-${BUILD_NUMBER}"

        DB_HOST = '127.0.0.1'
        DB_PORT = '5433'
        DB_NAME = 'payops'
        DB_USER = 'payops_admin'
        DB_PASSWORD = 'change_me_in_secrets_manager'
        REDIS_URL = 'redis://127.0.0.1:6379'
        PAYOPS_BACKEND_HOST_PORT = '3002'
        WORKER_HOST_PORT = '3004'
        BACKEND_URL = 'http://127.0.0.1:3002'
        PAYOPS_API_URL = 'http://127.0.0.1:3002'
        DOCKERHUB_NAMESPACE = 'abdalrhman1'
        SONAR_HOST_URL = 'http://sonarqube:9000'

        AWS_REGION = 'eu-north-1'
        ECR_REGISTRY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com'
        ECR_REPOSITORY = '950219439587.dkr.ecr.eu-north-1.amazonaws.com/payops'
        ECS_CLUSTER = 'payops-prod-cluster'
    }

    stages {
        stage('Setup & Compose Validation') {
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
                    docker compose config --quiet
                    yarn install --frozen-lockfile
                '''
            }
        }

        stage('Unit & Contract Tests') {
            steps {
                sh 'yarn test:unit'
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
                script {
                    def resolvedPorts = sh(
                        script: '''
                            node -e '
                                const net = require("node:net");
                                function isFree(port, host) {
                                    return new Promise((resolve) => {
                                        const srv = net.createServer();
                                        srv.once("error", () => resolve(false));
                                        srv.once("listening", () => srv.close(() => resolve(true)));
                                        srv.listen(port, host);
                                    });
                                }
                                async function pickPort(preferred, used) {
                                    let p = preferred;
                                    if (used.has(p) || !(await isFree(p, "0.0.0.0")) || !(await isFree(p, "127.0.0.1")) || !(await isFree(p, "::"))) {
                                        p = preferred + 10000;
                                        while (used.has(p) || !(await isFree(p, "0.0.0.0")) || !(await isFree(p, "127.0.0.1")) || !(await isFree(p, "::"))) {
                                            p += 1;
                                        }
                                    }
                                    used.add(p);
                                    return p;
                                }
                                (async () => {
                                    const used = new Set();
                                    const entries = [
                                        ["POSTGRES_HOST_PORT", 5433],
                                        ["REDIS_HOST_PORT", 6379],
                                        ["BACKEND_HOST_PORT", 3002],
                                        ["WORKER_HOST_PORT", 3004],
                                        ["MOCK_PSP_HOST_PORT", 4001],
                                        ["MOCK_PSP_SECONDARY_HOST_PORT", 4002],
                                        ["FRONTEND_HOST_PORT", 8080]
                                    ];
                                    for (const [name, preferred] of entries) {
                                        const port = await pickPort(preferred, used);
                                        console.log(`${name}=${port}`);
                                    }
                                })();
                            '
                        ''',
                        returnStdout: true
                    ).trim()

                    resolvedPorts.split('\n').each { line ->
                        def parts = line.split('=', 2)
                        if (parts.length == 2) {
                            env."${parts[0]}" = parts[1]
                        }
                    }

                    env.DB_PORT = env.POSTGRES_HOST_PORT
                    env.PAYOPS_BACKEND_HOST_PORT = env.BACKEND_HOST_PORT
                    env.DATABASE_URL = "postgresql://${env.DB_USER}:${env.DB_PASSWORD}@127.0.0.1:${env.POSTGRES_HOST_PORT}/${env.DB_NAME}"
                    env.REDIS_URL = "redis://127.0.0.1:${env.REDIS_HOST_PORT}"
                    env.API_BASE_URL = "http://127.0.0.1:${env.BACKEND_HOST_PORT}"
                    env.BACKEND_URL = "http://127.0.0.1:${env.BACKEND_HOST_PORT}"
                    env.PAYOPS_API_URL = "http://127.0.0.1:${env.BACKEND_HOST_PORT}"
                    env.WORKER_URL = "http://127.0.0.1:${env.WORKER_HOST_PORT}"
                    env.MOCK_PSP_URL = "http://127.0.0.1:${env.MOCK_PSP_HOST_PORT}"
                }

                sh '''
                    set -eu
                    echo "Using host ports: postgres=${POSTGRES_HOST_PORT}, redis=${REDIS_HOST_PORT}, backend=${BACKEND_HOST_PORT}, worker=${WORKER_HOST_PORT}, mock-psp=${MOCK_PSP_HOST_PORT}/${MOCK_PSP_SECONDARY_HOST_PORT}, frontend=${FRONTEND_HOST_PORT}"
                    docker compose up -d --wait --wait-timeout 120 backend worker frontend mock-psp

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        "http://127.0.0.1:${BACKEND_HOST_PORT}/health"

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        "http://127.0.0.1:${BACKEND_HOST_PORT}/status"

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        "http://127.0.0.1:${WORKER_HOST_PORT}/health"

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        "http://127.0.0.1:${MOCK_PSP_HOST_PORT}/health"

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        "http://127.0.0.1:${MOCK_PSP_SECONDARY_HOST_PORT}/health"

                    curl --fail --retry 30 --retry-connrefused \
                        --retry-delay 2 --max-time 5 \
                        "http://127.0.0.1:${FRONTEND_HOST_PORT}/"
                '''
            }
        }

        stage('Integration & Smoke Tests') {
            steps {
                sh 'yarn test:integration'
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

                                for svc in backend worker frontend mock-psp; do
                                    SRC="${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}"
                                    DST="${ECR_REPOSITORY}:b2b-${svc}"
                                    DST_BUILD="${ECR_REPOSITORY}:b2b-${svc}-${IMAGE_TAG}"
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

                                for svc in payops-app b2b-worker b2b-frontend b2b-mock-psp; do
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
                for svc in backend worker frontend mock-psp; do
                    docker rmi \
                        "${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}" \
                        "${ECR_REPOSITORY}:b2b-${svc}" \
                        "${ECR_REPOSITORY}:b2b-${svc}-${IMAGE_TAG}" 2>/dev/null || true
                done
                docker logout || true
                docker image prune -f --filter "until=24h" || true
            '''
        }
    }
}
