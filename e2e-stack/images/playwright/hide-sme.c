/*
 * Hides the CPU feature SME from the browser of the tests container (LD_PRELOAD, Dockerfile).
 *
 * The Chromium of the pinned Playwright image crashes on a machine that has SME but no SVE, as a Linux VM on an Apple M4
 * or M5 can: libyuv picks its SME routines by AT_HWCAP2, and their compiled entry runs an SVE instruction before it
 * switches to streaming mode. Each camera frame goes through them, so every case that scans a code fails. Chromium 155
 * has the fix (https://issues.chromium.org/558654023); remove this file once the image has that version or a newer one.
 *
 * Without the flag libyuv takes the routines it uses on every other arm64 machine. On amd64 the bits have no meaning.
 */
#define _GNU_SOURCE
#include <dlfcn.h>
#include <sys/auxv.h>

/* HWCAP2_SME to HWCAP2_SME_FA64 (bits 23 to 30) and HWCAP2_SME2 to HWCAP2_SME_F16F16 (bits 37 to 42). */
#define SME_BITS ((0xffUL << 23) | (0x3fUL << 37))

unsigned long getauxval(unsigned long type) {
  static unsigned long (*next)(unsigned long);
  if (!next) next = (unsigned long (*)(unsigned long))dlsym(RTLD_NEXT, "getauxval");
  unsigned long value = next(type);
  return type == AT_HWCAP2 ? value & ~SME_BITS : value;
}
