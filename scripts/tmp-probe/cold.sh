#!/bin/bash
# Wipes every iPhone simulator, so the next run starts as cold as a release.
xcrun simctl shutdown all; sleep 3
xcrun simctl erase all && echo wiped
