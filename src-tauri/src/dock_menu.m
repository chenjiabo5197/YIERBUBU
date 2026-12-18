#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <stdbool.h>

extern void pet_screens_changed(void);
extern void pet_exposure_changed(bool exposed);
extern void pet_power_changed(bool enabled);
extern void pet_session_active(bool active);
extern bool pet_resume_input(bool afterWake);
extern void pet_dock_settings(void);
extern void pet_dock_show(void);
extern void pet_dock_disable_pass_through(void);
extern void pet_dock_reset(void);

@interface PetDockActions : NSObject
+ (void)openSettings:(id)sender;
+ (void)showPet:(id)sender;
+ (void)disablePassThrough:(id)sender;
+ (void)resetPosition:(id)sender;
@end

@implementation PetDockActions
+ (void)openSettings:(id)sender { (void)sender; pet_dock_settings(); }
+ (void)showPet:(id)sender { (void)sender; pet_dock_show(); }
+ (void)disablePassThrough:(id)sender { (void)sender; pet_dock_disable_pass_through(); }
+ (void)resetPosition:(id)sender { (void)sender; pet_dock_reset(); }
@end

// AppKit asks its existing application delegate for this menu on the main thread.
static NSMenu *petDockMenu(id delegate, SEL command, NSApplication *app) {
    (void)delegate;
    (void)command;
    (void)app;
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
    [menu addItemWithTitle:@"设置…" action:@selector(openSettings:) keyEquivalent:@""].target = PetDockActions.class;
    [menu addItem:[NSMenuItem separatorItem]];
    [menu addItemWithTitle:@"显示桌宠" action:@selector(showPet:) keyEquivalent:@""].target = PetDockActions.class;
    [menu addItemWithTitle:@"关闭鼠标穿透" action:@selector(disablePassThrough:) keyEquivalent:@""].target = PetDockActions.class;
    [menu addItemWithTitle:@"重置位置" action:@selector(resetPosition:) keyEquivalent:@""].target = PetDockActions.class;
    return menu;
}

// Wake and session activation can arrive together. Allow just one deferred
// check on the main run loop, outside any active event-tap callback.
void schedule_pet_input_retry(void) {
    static bool pending = false;
    if (pending) return;
    pending = true;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        pending = false;
        pet_resume_input(false);
    });
}

static void checkPetInput(bool reset) {
    if (pet_resume_input(reset)) schedule_pet_input_retry();
}

// Locking the screen need not switch users or put the display to sleep.
// Treat the distributed signal only as a hint. Never trust its payload or
// change the session, permission or manual-pause state based on it.
static void observePetUnlock(NSNotificationCenter *center) {
    [center addObserverForName:@"com.apple.screenIsUnlocked" object:nil queue:NSOperationQueue.mainQueue
                  usingBlock:^(NSNotification *note) {
        (void)note;
        checkPetInput(true);
    }];
}

// Observe the pet window only. A settings or menu window may share the same Space.
void observe_pet_exposure(NSWindow *window) {
    [NSNotificationCenter.defaultCenter addObserverForName:NSWindowDidChangeOcclusionStateNotification
        object:window queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        NSWindow *pet = note.object;
        pet_exposure_changed((pet.occlusionState & NSWindowOcclusionStateVisible) != 0);
    }];
}

bool pet_low_power_mode(void) {
    if ([NSProcessInfo.processInfo isOperatingSystemAtLeastVersion:(NSOperatingSystemVersion){12, 0, 0}]) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunguarded-availability-new"
        return NSProcessInfo.processInfo.lowPowerModeEnabled;
#pragma clang diagnostic pop
    }
    return false;
}

bool install_pet_dock_menu(void) {
    if ([NSProcessInfo.processInfo isOperatingSystemAtLeastVersion:(NSOperatingSystemVersion){12, 0, 0}]) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunguarded-availability-new"
        [NSNotificationCenter.defaultCenter addObserverForName:NSProcessInfoPowerStateDidChangeNotification
                                                       object:nil queue:NSOperationQueue.mainQueue
                                                   usingBlock:^(NSNotification *note) {
            (void)note;
            pet_power_changed(pet_low_power_mode());
        }];
#pragma clang diagnostic pop
    }
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidChangeScreenParametersNotification
                                                   object:nil queue:NSOperationQueue.mainQueue
                                               usingBlock:^(NSNotification *note) {
        (void)note;
        // Run after AppKit has updated its screen list and repositioned windows.
        static bool pending = false;
        if (pending) return;
        pending = true;
        dispatch_async(dispatch_get_main_queue(), ^{
            pending = false;
            pet_screens_changed();
        });
    }];
    observePetUnlock(NSDistributedNotificationCenter.defaultCenter);
    NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
    [center addObserverForName:NSWorkspaceSessionDidResignActiveNotification object:nil
                        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        (void)note;
        pet_session_active(false);
    }];
    for (NSNotificationName name in @[NSWorkspaceDidWakeNotification, NSWorkspaceScreensDidWakeNotification,
                                      NSWorkspaceSessionDidBecomeActiveNotification]) {
        [center addObserverForName:name object:nil queue:NSOperationQueue.mainQueue
                       usingBlock:^(NSNotification *note) {
            if ([note.name isEqualToString:NSWorkspaceSessionDidBecomeActiveNotification]) {
                pet_session_active(true);
            }
            checkPetInput(true);
        }];
    }
    // Returning from Privacy & Security need not wake or activate the pet.
    // Recheck without losing a held key or requesting permission.
    [center addObserverForName:NSWorkspaceDidDeactivateApplicationNotification object:nil
                        queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        NSRunningApplication *app = note.userInfo[NSWorkspaceApplicationKey];
        if ([app.bundleIdentifier isEqualToString:@"com.apple.systempreferences"]) checkPetInput(false);
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidBecomeActiveNotification
                                                   object:nil queue:NSOperationQueue.mainQueue
                                               usingBlock:^(NSNotification *note) {
        (void)note;
        checkPetInput(false);
    }];
    id delegate = NSApp.delegate;
    if (!delegate || [delegate respondsToSelector:@selector(applicationDockMenu:)]) return false;
    return class_addMethod([delegate class], @selector(applicationDockMenu:), (IMP)petDockMenu, "@@:@");
}

void set_pet_overlay(NSWindow *window, bool enabled, bool isSettings) {
    NSWindowCollectionBehavior behavior = window.collectionBehavior;
    // Bring the existing settings window to the requesting Space without
    // pinning it to every desktop like the pet and its popup.
    if (isSettings) {
        behavior &= ~NSWindowCollectionBehaviorMoveToActiveSpace;
        if (enabled) behavior |= NSWindowCollectionBehaviorMoveToActiveSpace;
    }
    behavior &= ~(NSWindowCollectionBehaviorFullScreenPrimary | NSWindowCollectionBehaviorFullScreenNone | NSWindowCollectionBehaviorFullScreenAuxiliary);
    if (enabled) behavior |= NSWindowCollectionBehaviorFullScreenAuxiliary;
    if ([NSProcessInfo.processInfo isOperatingSystemAtLeastVersion:(NSOperatingSystemVersion){13, 0, 0}]) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunguarded-availability-new"
        behavior &= ~(NSWindowCollectionBehaviorPrimary | NSWindowCollectionBehaviorAuxiliary | NSWindowCollectionBehaviorCanJoinAllApplications);
        if (enabled) behavior |= NSWindowCollectionBehaviorCanJoinAllApplications;
#pragma clang diagnostic pop
    }
    window.collectionBehavior = behavior;
}
