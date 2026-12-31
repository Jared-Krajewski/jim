// Objective-C shim that exposes the Swift LiveTimerBridge class to the React
// Native bridge via the RCT_EXTERN_MODULE / RCT_EXTERN_METHOD pattern.
// This file must stay in the main app target alongside LiveTimerBridge.swift.

#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(LiveTimerBridge, RCTEventEmitter)

RCT_EXTERN_METHOD(getTimer:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(setCountdown:(NSDictionary *)timer)
RCT_EXTERN_METHOD(setDuration:(NSDictionary *)timer)

@end
