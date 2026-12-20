#!/bin/sh
set -eu

developer_library="/Library/Developer/CommandLineTools/Library/Developer"
frameworks="$developer_library/Frameworks"
swift_runtime="$developer_library/usr/lib"

if [ ! -d "$frameworks/Testing.framework" ]; then
  echo "Testing.framework was not found in the selected Command Line Tools." >&2
  exit 1
fi

DYLD_LIBRARY_PATH="$swift_runtime:$frameworks${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}" \
  swift test \
    -Xswiftc -F -Xswiftc "$frameworks" \
    -Xlinker -F -Xlinker "$frameworks" \
    -Xlinker -rpath -Xlinker "$frameworks" \
    -Xlinker -rpath -Xlinker "$swift_runtime" \
    "$@"
