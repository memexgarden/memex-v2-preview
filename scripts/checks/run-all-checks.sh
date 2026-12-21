#!/usr/bin/env bash

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
NC='\033[0m' # No Color

watch_mode=false

case "${1:-}" in
    --watch)
        watch_mode=true
        ;;
    "")
        ;;
    *)
        echo -e "${RED}Unknown option: $1${NC}"
        echo "Usage: $0 [--watch]"
        exit 2
        ;;
esac

export FEATUREBASE_JWT_SECRET="${FEATUREBASE_JWT_SECRET:-test-featurebase-secret}"

# Initialize arrays to store results
exit_codes=()
command_names=()

run_check() {
    local name=$1
    local cmd=$2
    echo "---------------------------------------------------"
    echo "Running: $name"
    echo "Command: $cmd"
    
    # Run the command
    eval "$cmd"
    local code=$?
    
    exit_codes+=($code)
    command_names+=("$name")
    
    if [ $code -eq 0 ]; then
        echo -e "${GREEN}SUCCESS: $name${NC}"
    else
        echo -e "${RED}FAILED: $name (Exit code: $code)${NC}"
    fi
}

# For parallel jobs
job_pids=()
job_names=()

run_check_parallel() {
    local name=$1
    local cmd=$2
    echo "---------------------------------------------------"
    echo "Starting parallel check: $name"
    echo "Command: $cmd"
    
    (
        eval "$cmd"
    ) &
    job_pids+=($!)
    job_names+=("$name")
}

if [ "$watch_mode" = true ]; then
    echo "Running all CI checks in watch mode..."

    trap 'echo ""; echo "Stopping watch checks..."; kill "${job_pids[@]}" 2>/dev/null; exit 130' INT TERM

    run_check_parallel "Web Extension - Check Watch" "pnpm run check:ext:watch"
    run_check_parallel "Backend - Check Watch" "pnpm run check:backend:watch"
    run_check_parallel "Mobile App - Check Watch" "pnpm --filter mobile run check:watch"
    run_check_parallel "Web Extension - Test Watch" "pnpm run test:ext"
    run_check_parallel "Backend - Test Watch" "pnpm run test:backend"
    run_check_parallel "Mobile App - Test Watch" "pnpm run test:mobile"

    wait
    exit $?
fi

echo "Running all CI checks..."

# Run non-test checks in parallel
run_check_parallel "Build Backend" "pnpm run build:backend"
run_check_parallel "Web Extension - Lint" "pnpm run lint:ext"
run_check_parallel "UI design" "pnpm run check:ui"
run_check_parallel "Web Extension - Check" "pnpm run check:ext"
run_check_parallel "Web Extension - Test Typecheck" "pnpm run check:ext:tests"
run_check_parallel "Backend - Lint" "pnpm run lint:backend"
run_check_parallel "Backend - Check" "pnpm run check:backend"
run_check_parallel "Backend - Test Typecheck" "pnpm run check:backend:tests"
run_check_parallel "Mobile App - Lint" "pnpm run lint:mobile"
run_check_parallel "Mobile App - Check" "pnpm run check:mobile"
run_check_parallel "Mobile App - Test Typecheck" "pnpm run check:mobile:tests"

# Wait for all parallel jobs and collect results
echo "---------------------------------------------------"
echo "Waiting for parallel checks to complete..."
for i in "${!job_pids[@]}"; do
    pid=${job_pids[$i]}
    name=${job_names[$i]}
    wait $pid
    code=$?
    
    exit_codes+=($code)
    command_names+=("$name")
    
    if [ $code -eq 0 ]; then
        echo -e "${GREEN}SUCCESS: $name${NC}"
    else
        echo -e "${RED}FAILED: $name (Exit code: $code)${NC}"
    fi
done

# Run CI Vitest suites in a single Vitest process after all other checks have finished
run_check "Vitest CI Test Suites" "pnpm run test:ci"

# Run alone after the other jobs so they do not distort frame timings.
run_check "Dashboard rendering" "pnpm run ci:local:project"

# Summary
echo ""
echo "==================================================="
echo "CI CHECKS SUMMARY"
echo "==================================================="
any_failed=false
for i in "${!command_names[@]}"; do
    if [ ${exit_codes[$i]} -eq 0 ]; then
        echo -e "${GREEN}✓ ${command_names[$i]}${NC}"
    else
        echo -e "${RED}✗ ${command_names[$i]}${NC}"
        any_failed=true
    fi
done
echo "==================================================="

if [ "$any_failed" = true ]; then
    echo -e "${RED}Some checks failed. Please see output above for details.${NC}"
    exit 1
else
    echo -e "${GREEN}All checks passed successfully!${NC}"
    exit 0
fi
