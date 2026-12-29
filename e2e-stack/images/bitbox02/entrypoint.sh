#!/usr/bin/env bash
# The simulator listens on its fixed port 15423; socat carries port 15424 of the container to it, whatever address the
# simulator binds. What it would show on its display goes to the container's log and to /screens/<instance>.log, which
# the tests read (specs/fixtures/bitbox02-simulators.ts); every start begins that file anew. stdbuf as in the maker's
# own tests: each line leaves the program when it is complete.
set -euo pipefail

socat TCP-LISTEN:15424,fork,reuseaddr TCP:127.0.0.1:15423 &
exec > >(tee "/screens/${BITBOX02_INSTANCE}.log")
exec stdbuf -oL /simulator
