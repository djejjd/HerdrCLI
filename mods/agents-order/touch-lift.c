// 触控板离手检测：每次拖动启动一次，仅在观察到有效接触随后全部离开时报告。
#include <CoreFoundation/CoreFoundation.h>
#include <ApplicationServices/ApplicationServices.h>
#include <dlfcn.h>
#include <stdatomic.h>
#include <stdio.h>

static atomic_int max_contacts;
static int contact_frame(void *device, void *contacts, int count, double time, int frame) {
    (void)device; (void)contacts; (void)time; (void)frame;
    if (count > 0) atomic_store(&max_contacts, count);
    if (count == 0 && atomic_load(&max_contacts) > 0) {
        puts("lift");
        fflush(stdout);
        _Exit(0);
    }
    return 0;
}

int main(void) {
    void *framework = dlopen("/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport", RTLD_NOW);
    if (!framework) return 2;
    void *(*create)(void) = dlsym(framework, "MTDeviceCreateDefault");
    void (*subscribe)(void *, void *) = dlsym(framework, "MTRegisterContactFrameCallback");
    void (*start)(void *, int) = dlsym(framework, "MTDeviceStart");
    if (!create || !subscribe || !start) return 3;
    void *device = create();
    if (!device) return 4;
    subscribe(device, contact_frame);
    start(device, 0);
    while (CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft))
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.03, false);
    puts(atomic_load(&max_contacts) ? "released-by-system" : "no-contact");
    return 0;
}
