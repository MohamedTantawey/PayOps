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
        AWS_REGION = 'eu-north-1'
        ECR_REGISTRY = '341147942717.dkr.ecr.eu-north-1.amazonaws.com'
        GITOPS_REPO   = 'abdalrhman-mostafa/payops-gitops'
        GITOPS_BRANCH = "main"
        GITOPS_PATH   = "apps/payops/overlays/prod"
    }

    stages {
        stage('Initialize build metadata') {
            steps {
                script {
                    def shortCommit = sh(
                        script: 'git rev-parse --short=7 HEAD',
                        returnStdout: true
                    ).trim()

                    env.IMAGE_TAG = "${env.BUILD_NUMBER}-${shortCommit}"
                    env.COMPOSE_PROJECT_NAME = "payops-${env.BUILD_NUMBER}-${shortCommit}"
                    env.PAYOPS_ECOMMERCE_NETWORK =
                        "${env.COMPOSE_PROJECT_NAME}-ecommerce-backend"

                    echo "Build number: ${env.BUILD_NUMBER}"
                    echo "Commit: ${shortCommit}"
                    echo "Compose project: ${env.COMPOSE_PROJECT_NAME}"
                    echo "Image tag: ${env.IMAGE_TAG}"
                }
            }
        }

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

        stage('Unit tests and coverage') {
            steps {
                sh 'yarn test:coverage'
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

        stage('Push EKS images to ECR') {
            when { branch 'main' }
            steps {
                withAWS(credentials: 'aws-cred-eks-id', region: "${AWS_REGION}") {
                    sh '''
                        set -eu
                        ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
                        if [ "$ACCOUNT_ID" != "341147942717" ]; then
                            echo "AWS credentials resolve to account $ACCOUNT_ID, expected 341147942717."
                            exit 1
                        fi

                        aws ecr get-login-password --region "$AWS_REGION" | \
                            docker login --username AWS --password-stdin "$ECR_REGISTRY"

                        for svc in backend frontend worker mock-psp; do
                            SOURCE="${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}"
                            TARGET="${ECR_REGISTRY}/payops-${svc}:${IMAGE_TAG}"
                            docker tag "$SOURCE" "$TARGET"
                            docker push "$TARGET"
                        done

                        docker logout "$ECR_REGISTRY"
                    '''
                }
            }
        }

        stage('Push backup images to Docker Hub') {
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

                        DOCKER_CONFIG="$(mktemp -d)"
                        export DOCKER_CONFIG
                        trap 'docker logout >/dev/null 2>&1 || true; rm -rf "$DOCKER_CONFIG"' EXIT

                        printf '%s' "$DH_TOKEN" | \
                            docker login --username "$DH_USER" --password-stdin

                        for svc in backend frontend worker mock-psp; do
                            IMAGE="${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}"
                            docker push "$IMAGE"
                        done
                    '''
                }
            }
        }

        stage('Open GitOps deployment PR') {
            when { branch 'main' }
            steps {
                withCredentials([usernamePassword(
                    credentialsId: 'github-token',
                    usernameVariable: 'GH_USER',
                    passwordVariable: 'GH_TOKEN'
                )]) {
                    sh '''
                        set -eu
                        set +x
                        command -v gh
                        export GH_TOKEN
                        gh auth setup-git --hostname github.com

                        TMP_DIR="$(mktemp -d)"
                        trap 'rm -rf "$TMP_DIR"' EXIT
                        gh repo clone "$GITOPS_REPO" "$TMP_DIR/gitops"

                        cd "$TMP_DIR/gitops"
                        BRANCH="ci/payops-${IMAGE_TAG}"
                        FILE="${GITOPS_PATH}/kustomization.yaml"

                        if git ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
                            git fetch origin "$BRANCH:refs/remotes/origin/$BRANCH"
                            git checkout -B "$BRANCH" "origin/$BRANCH"
                        else
                            git checkout -b "$BRANCH"
                        fi

                        for svc in backend frontend worker mock-psp; do
                            sed -i "/payops-${svc}/,/newTag:/ s/newTag:.*/newTag: \\"${IMAGE_TAG}\\"/" "$FILE"
                            if ! sed -n "/payops-${svc}/,/newTag:/p" "$FILE" | grep -Fq "newTag: \\"${IMAGE_TAG}\\""; then
                                echo "Failed to update payops-${svc} image tag in $FILE."
                                exit 1
                            fi
                        done

                        git diff --check
                        if ! git diff --quiet -- "$FILE"; then
                            git config user.name "jenkins-ci"
                            git config user.email "jenkins-ci@users.noreply.github.com"
                            git add "$FILE"
                            git commit -m "Deploy PayOps build ${IMAGE_TAG}"
                            git push --set-upstream origin "$BRANCH"
                        elif ! git ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
                            echo "GitOps already uses image tag ${IMAGE_TAG}; no PR is needed."
                            exit 0
                        fi

                        if gh pr view "$BRANCH" --repo "$GITOPS_REPO" >/dev/null 2>&1; then
                            echo "GitOps PR already exists for ${IMAGE_TAG}."
                        else
                            gh pr create \
                                --repo "$GITOPS_REPO" \
                                --base "$GITOPS_BRANCH" \
                                --head "$BRANCH" \
                                --title "Deploy PayOps build ${IMAGE_TAG}" \
                                --body "Updates PayOps production images to build ${IMAGE_TAG}."
                        fi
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
                docker compose down --volumes --remove-orphans || true
                docker logout "$ECR_REGISTRY" || true

                if [ "$PAYOPS_NETWORK_CREATED" = "true" ]; then
                    docker network rm "$PAYOPS_ECOMMERCE_NETWORK" || true
                fi

                for svc in backend frontend worker mock-psp; do
                    docker rmi \
                        "${DOCKERHUB_NAMESPACE}/payops-${svc}:${IMAGE_TAG}" \
                        "${ECR_REGISTRY}/payops-${svc}:${IMAGE_TAG}" 2>/dev/null || true
                done
            '''
        }
    }
}
