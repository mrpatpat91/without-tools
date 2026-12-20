# syntax=docker/dockerfile-upstream:master-labs@sha256:1eb9867bf5a9c7208c91d8c81a131c9a75e8cbc234e9584d62cd454fac390412

# A controlled, single-thread FFmpeg WASM replacement. Every fetched archive
# has both an immutable commit URL and its release-source-offer SHA-256.
ARG FFMPEG_BUILD_PLATFORM=linux/amd64
FROM --platform=$FFMPEG_BUILD_PLATFORM emscripten/emsdk:3.1.40@sha256:c1e807a6e03ac5bd5b37bae2ace3c46c08579e2ddeb951037a3b8dac7067f2cc AS emsdk-base
ARG EXTRA_CFLAGS
ARG EXTRA_LDFLAGS
ARG FFMPEG_ST
ARG FFMPEG_MT
ENV INSTALL_DIR=/opt
ENV FFMPEG_VERSION=4729204c17f756e186d622060088371d10b34f7e
ENV CFLAGS="-I$INSTALL_DIR/include $EXTRA_CFLAGS"
ENV CXXFLAGS="$CFLAGS"
ENV LDFLAGS="-L$INSTALL_DIR/lib $CFLAGS $EXTRA_LDFLAGS"
ENV EM_PKG_CONFIG_PATH=$INSTALL_DIR/lib/pkgconfig:/emsdk/upstream/emscripten/system/lib/pkgconfig
ENV EM_TOOLCHAIN_FILE=$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake
ENV PKG_CONFIG_PATH=$EM_PKG_CONFIG_PATH
ENV FFMPEG_ST=$FFMPEG_ST
ENV FFMPEG_MT=$FFMPEG_MT
WORKDIR /src
RUN apt-get update && \
    apt-get install --no-install-recommends -y pkg-config autoconf automake libtool ragel && \
    rm -rf /var/lib/apt/lists/*

# Fail before compilation if the checked-in recipe, source copies, patch state,
# or configuration inventory no longer matches its canonical digest list.
FROM emsdk-base AS recipe-verifier
WORKDIR /recipe
COPY . /recipe
RUN bash ./verify-vendored-sources.sh && bash ./verify-build-inputs.sh

# Build x264. Do not change these URLs without updating copyleft/SOURCE_OFFER.json.
FROM emsdk-base AS x264-builder
ADD --checksum=sha256:75434a5a1f2d7d4314821c6054dd300731d69e2fa73314ba4a5ec9df38d4ec80 \
    https://codeload.github.com/ffmpegwasm/x264/tar.gz/33cac6b77d5b9259c552156013a817ab23119612 /tmp/x264.tar.gz
RUN tar -xzf /tmp/x264.tar.gz --strip-components=1 -C /src && rm /tmp/x264.tar.gz
COPY build/x264.sh /src/build.sh
RUN mkdir -p /build-logs && \
    bash -o pipefail -c 'bash -x /src/build.sh 2>&1 | tee /build-logs/x264-build.log'

# Build libvpx.
FROM emsdk-base AS libvpx-builder
ADD --checksum=sha256:12181ed27342415e8b01bf09abfbf1dfa27a6a32f302fb78b48bd70efe50f702 \
    https://codeload.github.com/ffmpegwasm/libvpx/tar.gz/10b9492dcf05b652e2e4b370e205bd605d421972 /tmp/libvpx.tar.gz
RUN tar -xzf /tmp/libvpx.tar.gz --strip-components=1 -C /src && rm /tmp/libvpx.tar.gz
COPY build/libvpx.sh /src/build.sh
RUN mkdir -p /build-logs && \
    bash -o pipefail -c 'bash -x /src/build.sh 2>&1 | tee /build-logs/libvpx-build.log'

# Build LAME.
FROM emsdk-base AS lame-builder
ADD --checksum=sha256:0d97ba0776988f5730e0ce1fa936e7c5d6836c757993ba55073513fe89cf410a \
    https://codeload.github.com/ffmpegwasm/lame/tar.gz/2badea1974ae36cb8312afe99cff1e6b3b5decee /tmp/lame.tar.gz
RUN tar -xzf /tmp/lame.tar.gz --strip-components=1 -C /src && rm /tmp/lame.tar.gz
COPY build/lame.sh /src/build.sh
RUN mkdir -p /build-logs && \
    bash -o pipefail -c 'bash -x /src/build.sh 2>&1 | tee /build-logs/lame-build.log'

# Build Opus.
FROM emsdk-base AS opus-builder
ADD --checksum=sha256:c6d574b17d70b8c289d997a8ac81314cf1fd8c52237c421b2ee34e69cea85bf8 \
    https://codeload.github.com/ffmpegwasm/opus/tar.gz/e85ed7726db5d677c9c0677298ea0cb9c65bdd23 /tmp/opus.tar.gz
RUN tar -xzf /tmp/opus.tar.gz --strip-components=1 -C /src && rm /tmp/opus.tar.gz
COPY build/opus.sh /src/build.sh
RUN mkdir -p /build-logs && \
    bash -o pipefail -c 'bash -x /src/build.sh 2>&1 | tee /build-logs/opus-build.log'

# Build zlib.
FROM emsdk-base AS zlib-builder
ADD --checksum=sha256:6d4d6640ca3121620995ee255945161821218752b551a1a180f4215f7d124d45 \
    https://codeload.github.com/ffmpegwasm/zlib/tar.gz/cacf7f1d4e3d44d871b605da3b647f07d718623f /tmp/zlib.tar.gz
RUN tar -xzf /tmp/zlib.tar.gz --strip-components=1 -C /src && rm /tmp/zlib.tar.gz
COPY build/zlib.sh /src/build.sh
RUN mkdir -p /build-logs && \
    bash -o pipefail -c 'bash -x /src/build.sh 2>&1 | tee /build-logs/zlib-build.log'

# Build FFmpeg against exactly the linked libraries above.
FROM emsdk-base AS ffmpeg-base
ADD --checksum=sha256:0d7ad57d4dd851d577fc6c19e5cec5b6e5faaeb2dbd52ab76127e3c3763fec6d \
    https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/4729204c17f756e186d622060088371d10b34f7e /tmp/ffmpeg.tar.gz
RUN tar -xzf /tmp/ffmpeg.tar.gz --strip-components=1 -C /src && rm /tmp/ffmpeg.tar.gz
COPY --from=x264-builder $INSTALL_DIR $INSTALL_DIR
COPY --from=libvpx-builder $INSTALL_DIR $INSTALL_DIR
COPY --from=lame-builder $INSTALL_DIR $INSTALL_DIR
COPY --from=opus-builder $INSTALL_DIR $INSTALL_DIR
COPY --from=zlib-builder $INSTALL_DIR $INSTALL_DIR

FROM ffmpeg-base AS ffmpeg-builder
COPY build/ffmpeg.sh /src/build.sh
RUN mkdir -p /src/build-logs && \
    bash -o pipefail -c 'bash -x /src/build.sh \
      --enable-gpl \
      --enable-libx264 \
      --enable-libvpx \
      --enable-libmp3lame \
      --enable-libopus \
      --enable-zlib 2>&1 | tee /src/build-logs/ffmpeg-build.log'

# Link ffmpeg.wasm's pinned command wrapper to the FFmpeg libraries.
FROM ffmpeg-builder AS ffmpeg-wasm-builder
COPY src/bind /src/src/bind
COPY src/fftools /src/src/fftools
COPY build/ffmpeg-wasm.sh /src/build.sh
ENV FFMPEG_LIBS="-lx264 -lvpx -lmp3lame -lopus -lz"
RUN mkdir -p /src/dist/umd /src/dist/esm && \
    bash -o pipefail -c 'bash -x /src/build.sh ${FFMPEG_LIBS} \
      -o dist/umd/ffmpeg-core.js 2>&1 | tee /src/build-logs/ffmpeg-wasm-umd.log' && \
    bash -o pipefail -c 'bash -x /src/build.sh ${FFMPEG_LIBS} \
      -sEXPORT_ES6 \
      -o dist/esm/ffmpeg-core.js 2>&1 | tee /src/build-logs/ffmpeg-wasm-esm.log'
COPY --from=recipe-verifier /recipe/build-inputs.sha256 /recipe/configuration.txt /recipe/source-archives.txt /src/build-provenance/
COPY --from=recipe-verifier /recipe/patches /src/build-provenance/patches
RUN cd /src && find dist -type f -print0 | sort -z | xargs -0 sha256sum > /src/build-provenance/runtime.assets.sha256

# `docker buildx build --target exportor --output type=local,dest=... .`
# emits both runtime files and their configure/link evidence.
FROM scratch AS exportor
COPY --from=ffmpeg-wasm-builder /src/dist /dist
COPY --from=ffmpeg-wasm-builder /src/build-provenance /provenance
COPY --from=x264-builder /build-logs/x264-build.log /logs/x264-build.log
COPY --from=libvpx-builder /build-logs/libvpx-build.log /logs/libvpx-build.log
COPY --from=lame-builder /build-logs/lame-build.log /logs/lame-build.log
COPY --from=opus-builder /build-logs/opus-build.log /logs/opus-build.log
COPY --from=zlib-builder /build-logs/zlib-build.log /logs/zlib-build.log
COPY --from=ffmpeg-builder /src/build-logs/ffmpeg-build.log /logs/ffmpeg-build.log
COPY --from=ffmpeg-builder /src/ffbuild/config.log /logs/ffmpeg-config.log
COPY --from=ffmpeg-wasm-builder /src/build-logs/ffmpeg-wasm-umd.log /logs/ffmpeg-wasm-umd.log
COPY --from=ffmpeg-wasm-builder /src/build-logs/ffmpeg-wasm-esm.log /logs/ffmpeg-wasm-esm.log
