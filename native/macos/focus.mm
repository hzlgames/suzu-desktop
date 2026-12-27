// Loaded in the signed Electron main process. No event tap, key contents,
// accessibility permission or external helper is used on macOS.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#include <node_api.h>
#include <cmath>
#include <vector>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

static NSString *Identifier(NSRunningApplication *app) {
    return app.bundleIdentifier ?: app.executableURL.lastPathComponent ?: app.localizedName ?: @"";
}
static napi_value Current(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        NSWorkspace *space = NSWorkspace.sharedWorkspace;
        NSRunningApplication *front = space.frontmostApplication;
        // While switching apps the workspace can still name us (or nobody)
        // after AppKit has resigned focus. Only accept a correction if the
        // active menu owner also owns the first normal window on this Space.
        NSRunningApplication *alternate = nil;
        if ((!front || front.processIdentifier == getpid()) && !NSApp.isActive && !NSApp.keyWindow) {
            NSRunningApplication *menu = space.menuBarOwningApplication;
            if (menu.active && menu.processIdentifier != getpid() && !menu.hidden &&
                menu.activationPolicy == NSApplicationActivationPolicyRegular) alternate = menu;
        }
        size_t argc = 1;
        napi_value arg;
        bool includeApps = false;
        napi_get_cb_info(env,info,&argc,&arg,nullptr,nullptr);
        if (argc) napi_get_value_bool(env,arg,&includeApps);
        NSMutableArray *regular = [NSMutableArray array];
        NSMutableSet *regularPids = [NSMutableSet set];
        NSMutableDictionary *apps = [NSMutableDictionary dictionary];
        NSMutableDictionary *names = [NSMutableDictionary dictionary];
        NSMutableArray *windows = [NSMutableArray array];
        for (NSRunningApplication *app in space.runningApplications) {
            if (app.processIdentifier > 0) {
                apps[@(app.processIdentifier)] = Identifier(app);
                names[@(app.processIdentifier)] = app.localizedName ?: @"";
                if (app.activationPolicy == NSApplicationActivationPolicyRegular) {
                    [regularPids addObject:@(app.processIdentifier)];
                    if (includeApps && app.processIdentifier != getpid()) [regular addObject:@{@"id":Identifier(app), @"name":app.localizedName ?: @""}];
                }
            }
        }
        // Window order is front to back. The caller uses bounds to mask
        // excluded windows on the captured display, including background apps.
        CFArrayRef list = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly |
                            kCGWindowListExcludeDesktopElements, kCGNullWindowID);
        BOOL hasOwnerWindow = NO;
        NSDictionary *visible = nil;
        for (NSDictionary *item in CFBridgingRelease(list)) {
            int layer = [item[(id)kCGWindowLayer] intValue];
            if (layer < 0 || layer > 1000 || [item[(id)kCGWindowAlpha] doubleValue] < 0.01) continue;
            NSNumber *pid = item[(id)kCGWindowOwnerPID];
            CGRect r;
            if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)item[(id)kCGWindowBounds],&r)
                || r.size.width < 2 || r.size.height < 2 || !pid) continue;
            // With "always on top" off our nonactivating pet can be on
            // layer zero. Keep it in the mask list, never treat it as a document.
            NSNumber *number = item[(id)kCGWindowNumber];
            BOOL pet = pid.intValue == getpid() && layer == 0 &&
                ([NSApp windowWithWindowNumber:number.integerValue].styleMask & NSWindowStyleMaskNonactivatingPanel);
            if (alternate && !pet && layer == 0 && r.size.width >= 80 && r.size.height >= 60) {
                if (pid.intValue == alternate.processIdentifier) front = alternate;
                alternate = nil;
            }
            BOOL current = pid.intValue == front.processIdentifier;
            // NSWorkspace can still report an app after its last window on
            // this Space closes. Only return a fallback when it has no window.
            if (current && !pet && layer == 0 && r.size.width >= 80 && r.size.height >= 60) hasOwnerWindow = YES;
            if (!visible && !hasOwnerWindow && !pet && layer == 0 && r.size.width >= 220 && r.size.height >= 170 &&
                [regularPids containsObject:pid] && number) {
                visible = @{@"window":number, @"pid":pid, @"title":item[(id)kCGWindowName] ?: @""};
            }
            NSString *title = current ? item[(id)kCGWindowName] : nil;
            [windows addObject:@{@"id":apps[pid] ?: item[(id)kCGWindowOwnerName] ?: @"",
                @"name":names[pid] ?: @"",
                @"window":number ?: @0, @"front":@(current && !pet), @"own":@(pid.intValue == getpid()),
                @"title":title ?: @"", @"layer":@(layer), @"x":@(r.origin.x), @"y":@(r.origin.y),
                @"width":@(r.size.width), @"height":@(r.size.height)}];
            if (windows.count >= 180) break;
        }
        double keyIdle = CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGEventKeyDown);
        NSDictionary *result = @{@"id":Identifier(front), @"name":front.localizedName ?: @"",
            @"own":@(front.processIdentifier == getpid()),
            @"secure":@(IsSecureEventInputEnabled()), @"keyIdle":@(std::isfinite(keyIdle) ? MIN(86400., keyIdle) : 86400.),
            @"windows":windows, @"applications":regular, @"visible":!hasOwnerWindow && visible ? visible : NSNull.null};
        NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
        napi_value out;
        if (!json || napi_create_string_utf8(env, (const char *)json.bytes, json.length, &out)!=napi_ok) {
            napi_throw_error(env,NULL,"FOCUS");
            return NULL;
        }
        return out;
    }
}

// Only an explicit invitation may hand focus back. Don't activate anything
// if a real window took focus between the window list and this call.
static napi_value ReturnFocus(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t argc = 1;
        napi_value arg, out;
        int32_t pid = 0;
        napi_get_cb_info(env,info,&argc,&arg,nullptr,nullptr);
        BOOL ok = NO;
        if (argc && napi_get_value_int32(env,arg,&pid) == napi_ok && pid > 0 && pid != getpid() &&
            NSApp.isActive && NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == getpid() &&
            !NSApp.keyWindow && !IsSecureEventInputEnabled()) {
            NSRunningApplication *target = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
            if (target && !target.hidden && target.activationPolicy == NSApplicationActivationPolicyRegular)
                ok = [target activateWithOptions:0];
        }
        napi_get_boolean(env,ok,&out);
        return out;
    }
}

// Resolve a single screenshot in a worker thread. ScreenCaptureKit composites
// the display without our own windows, so a translucent pet never comments on
// itself or occludes the document. Other protected windows are masked in JS.
struct Shot {
    napi_deferred deferred{};
    napi_async_work work{};
    uint32_t display{}, width{}, height{};
    std::vector<uint8_t> buffer;
};
static void RenderShot(napi_env env, void *opaque) {
    @autoreleasepool {
        if (@available(macOS 14.0, *)) {
            auto *job = static_cast<Shot *>(opaque);
            dispatch_semaphore_t ready = dispatch_semaphore_create(0);
            __block SCShareableContent *content = nil;
            [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES
                completionHandler:^(SCShareableContent *answer, NSError *error) {
                    if (!error) content = answer;
                    dispatch_semaphore_signal(ready);
                }];
            if (dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, 1800 * NSEC_PER_MSEC))) return;
            SCDisplay *screen = nil;
            for (SCDisplay *each in content.displays) {
                if (each.displayID == job->display) { screen = each; break; }
            }
            if (!screen) return;
            NSMutableArray *omit = [NSMutableArray array];
            for (SCRunningApplication *app in content.applications) {
                if (app.processID == getpid() || [app.bundleIdentifier isEqualToString:@"local.suzu.desktop"]) {
                    [omit addObject:app];
                }
            }
            if (!omit.count) return;
            SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:screen
                excludingApplications:omit exceptingWindows:@[]];
            SCStreamConfiguration *config = [SCStreamConfiguration new];
            config.width = job->width;
            config.height = job->height;
            config.showsCursor = NO;
            config.preservesAspectRatio = YES;
            __block id retainedImage = nil;
            [SCScreenshotManager captureImageWithFilter:filter configuration:config
                completionHandler:^(CGImageRef image, NSError *error) {
                    if (image && !error) retainedImage = (__bridge id)image;
                    dispatch_semaphore_signal(ready);
                }];
            if (dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, 1800 * NSEC_PER_MSEC)) || !retainedImage) return;
            CGColorSpaceRef color = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
            if (!color) return;
            job->buffer.resize(job->width * job->height * 4);
            CGContextRef dst = CGBitmapContextCreate(job->buffer.data(),job->width,job->height,8,
                job->width*4,color,(uint32_t)kCGBitmapByteOrder32Little | (uint32_t)kCGImageAlphaPremultipliedFirst);
            CGColorSpaceRelease(color);
            if (!dst) { job->buffer.clear(); return; }
            CGContextDrawImage(dst,CGRectMake(0,0,job->width,job->height),(__bridge CGImageRef)retainedImage);
            CGContextRelease(dst);
        }
    }
}
static void FinishShot(napi_env env, napi_status status, void *opaque) {
    auto *job = static_cast<Shot *>(opaque);
    napi_value result;
    if (status != napi_ok || job->buffer.empty() ||
        napi_create_buffer_copy(env,job->buffer.size(),job->buffer.data(),nullptr,&result) != napi_ok) {
        napi_get_null(env,&result);
    }
    napi_resolve_deferred(env,job->deferred,result);
    napi_delete_async_work(env,job->work);
    delete job;
}
static napi_value Capture(napi_env env,napi_callback_info info) {
    size_t argc=3;
    napi_value args[3], promise, label;
    auto *job = new Shot;
    napi_get_cb_info(env,info,&argc,args,nullptr,nullptr);
    if (argc!=3 || napi_get_value_uint32(env,args[0],&job->display)!=napi_ok ||
        napi_get_value_uint32(env,args[1],&job->width)!=napi_ok || napi_get_value_uint32(env,args[2],&job->height)!=napi_ok ||
        !job->width || !job->height || job->width>1536 || job->height>1536) {
        delete job;
        napi_throw_range_error(env,nullptr,"SIZE");
        return nullptr;
    }
    napi_create_promise(env,&job->deferred,&promise);
    napi_create_string_utf8(env,"suzu.display",NAPI_AUTO_LENGTH,&label);
    if (napi_create_async_work(env,nullptr,label,RenderShot,FinishShot,job,&job->work)!=napi_ok ||
        napi_queue_async_work(env,job->work)!=napi_ok) {
        if (job->work) napi_delete_async_work(env,job->work);
        napi_value empty; napi_get_null(env,&empty);
        napi_resolve_deferred(env,job->deferred,empty);
        delete job;
    }
    return promise;
}

static napi_value Init(napi_env env,napi_value exports) {
    napi_value fn;
    napi_create_function(env,"current",NAPI_AUTO_LENGTH,Current,nullptr,&fn);
    napi_set_named_property(env,exports,"current",fn);
    napi_create_function(env,"returnFocus",NAPI_AUTO_LENGTH,ReturnFocus,nullptr,&fn);
    napi_set_named_property(env,exports,"returnFocus",fn);
    napi_create_function(env,"capture",NAPI_AUTO_LENGTH,Capture,nullptr,&fn);
    napi_set_named_property(env,exports,"capture",fn);
    return exports;
}
NAPI_MODULE(suzu_focus,Init)
