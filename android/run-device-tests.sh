#!/bin/bash
# Runs the tests on the connected (virtual) phone and collects the screenshots
cd "$(dirname "$0")"
mkdir -p test-results
adb logcat -c
gradle --no-daemon connectedDebugAndroidTest > test-results/gradle.txt 2>&1
result=$?
tail -80 test-results/gradle.txt
adb logcat -d > test-results/logcat.txt
for file in $(adb shell ls /sdcard/Download/ | tr -d '\r' | grep '^queuerate-'); do
  adb pull "/sdcard/Download/$file" test-results/
done
exit $result
