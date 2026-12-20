// Electron reports no phase for trackpad scrolling, so a swipe cannot tell lifted fingers from momentum.
// A local event monitor passes the phases on and leaves every event untouched.
#import <AppKit/AppKit.h>
#include <node_api.h>

struct Scroll {
  const char* phase;
  double x;
  double y;
};

static napi_threadsafe_function listener = nullptr;

static const char* PhaseName(NSEvent* event) {
  if (event.momentumPhase != NSEventPhaseNone) return nullptr;
  if (event.phase & NSEventPhaseBegan) return "begin";
  if (event.phase & NSEventPhaseChanged) return "move";
  if (event.phase & NSEventPhaseEnded) return "end";
  if (event.phase & NSEventPhaseCancelled) return "cancel";
  return nullptr;
}

static void Deliver(napi_env env, napi_value callback, void*, void* data) {
  Scroll* scroll = static_cast<Scroll*>(data);
  if (env && callback) {
    napi_value receiver, args[3];
    napi_get_undefined(env, &receiver);
    napi_create_string_utf8(env, scroll->phase, NAPI_AUTO_LENGTH, &args[0]);
    napi_create_double(env, scroll->x, &args[1]);
    napi_create_double(env, scroll->y, &args[2]);
    napi_call_function(env, receiver, callback, 3, args, nullptr);
  }
  delete scroll;
}

// Calls back with a phase and the distance in the direction of the DOM's deltaX and deltaY.
static napi_value Watch(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1], name;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1 || listener) return nullptr;
  napi_create_string_utf8(env, "scroll-gesture", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, args[0], nullptr, name, 0, 1, nullptr, nullptr, nullptr, Deliver, &listener) !=
      napi_ok) {
    napi_throw_error(env, nullptr, "Could not watch scroll gestures");
    return nullptr;
  }
  napi_unref_threadsafe_function(env, listener);
  [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel
                                        handler:^NSEvent*(NSEvent* event) {
                                          if (const char* phase = PhaseName(event)) {
                                            Scroll* scroll =
                                                new Scroll{phase, -event.scrollingDeltaX, -event.scrollingDeltaY};
                                            if (napi_call_threadsafe_function(listener, scroll, napi_tsfn_nonblocking) !=
                                                napi_ok)
                                              delete scroll;
                                          }
                                          return event;
                                        }];
  return nullptr;
}

static napi_value Tap(napi_env, napi_callback_info) {
  [[NSHapticFeedbackManager defaultPerformer] performFeedbackPattern:NSHapticFeedbackPatternAlignment
                                                     performanceTime:NSHapticFeedbackPerformanceTimeNow];
  return nullptr;
}

NAPI_MODULE_INIT() {
  napi_value watch, tap;
  napi_create_function(env, "watch", NAPI_AUTO_LENGTH, Watch, nullptr, &watch);
  napi_create_function(env, "tap", NAPI_AUTO_LENGTH, Tap, nullptr, &tap);
  napi_set_named_property(env, exports, "watch", watch);
  napi_set_named_property(env, exports, "tap", tap);
  return exports;
}
