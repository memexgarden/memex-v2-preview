#!/bin/bash
export E2E_NAMESPACE="$E2E_NS" E2E_MOBILE_PLATFORM=ios E2E_MOBILE_PROVIDER=testing/e2e/mobile/ci-device-provider.ts E2E_MOBILE_APP_ID=garden.memex.go.main E2E_MOBILE_APP_PATH="$PWD/.cache/e2e/${E2E_NS}-app/ios/Memex.app"
exec pnpm run test:e2e:mobile
