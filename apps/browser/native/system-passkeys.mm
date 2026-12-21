// Passkeys through the macOS system sheet, the way Safari gets them: iCloud Keychain, credential provider extensions
// such as 1Password, phones over hybrid transport and, on macOS 14.4 or later, USB/NFC security keys. Apple serves these browser requests only to an app signed with
// com.apple.developer.web-browser.public-key-credential, so available() reports whether this process carries it.
// The main process validates every value before it reaches request(); this file only translates.
#import <AppKit/AppKit.h>
#import <AuthenticationServices/AuthenticationServices.h>
#import <Security/Security.h>
#include <node_api.h>

static NSString* const kBrowserEntitlement = @"com.apple.developer.web-browser.public-key-credential";

struct Outcome {
  NSString* __strong error;  // a DOMException name, or nil
  NSString* __strong message;
  NSDictionary<NSString*, id>* __strong result;
  NSArray<NSDictionary<NSString*, id>*>* __strong list;  // listCredentials() answers with this instead of result
};

API_AVAILABLE(macos(13.5))
@interface YalqenPasskeyRequest : NSObject <ASAuthorizationControllerDelegate,
                                            ASAuthorizationControllerPresentationContextProviding>
@property(nonatomic, strong) NSWindow* window;
@property(nonatomic, strong) ASAuthorizationController* controller;
@property(nonatomic) napi_threadsafe_function done;
- (void)finish:(Outcome*)outcome;
@end

// The one request on screen; the system sheet shows one at a time.
static YalqenPasskeyRequest* current API_AVAILABLE(macos(13.5)) = nil;

// NSData becomes a Buffer, anything else its description.
static napi_value JsObject(napi_env env, NSDictionary<NSString*, id>* fields) {
  napi_value object;
  napi_create_object(env, &object);
  for (NSString* key in fields) {
    id value = fields[key];
    napi_value converted;
    if ([value isKindOfClass:NSData.class]) {
      NSData* data = value;
      napi_create_buffer_copy(env, data.length, data.bytes, nullptr, &converted);
    } else {
      napi_create_string_utf8(env, [value description].UTF8String, NAPI_AUTO_LENGTH, &converted);
    }
    napi_set_named_property(env, object, key.UTF8String, converted);
  }
  return object;
}

static void Deliver(napi_env env, napi_value callback, void*, void* data) {
  Outcome* outcome = static_cast<Outcome*>(data);
  if (env && callback) {
    napi_value receiver, args[2];
    napi_get_undefined(env, &receiver);
    if (outcome->error) {
      napi_value error, name, message;
      napi_create_object(env, &error);
      napi_create_string_utf8(env, outcome->error.UTF8String, NAPI_AUTO_LENGTH, &name);
      napi_create_string_utf8(env, (outcome->message ?: @"").UTF8String, NAPI_AUTO_LENGTH, &message);
      napi_set_named_property(env, error, "name", name);
      napi_set_named_property(env, error, "message", message);
      args[0] = error;
      napi_get_undefined(env, &args[1]);
    } else if (outcome->list) {
      napi_get_null(env, &args[0]);
      napi_create_array_with_length(env, outcome->list.count, &args[1]);
      for (NSUInteger index = 0; index < outcome->list.count; index++)
        napi_set_element(env, args[1], (uint32_t)index, JsObject(env, outcome->list[index]));
    } else {
      napi_get_null(env, &args[0]);
      args[1] = JsObject(env, outcome->result);
    }
    napi_call_function(env, receiver, callback, 2, args, nullptr);
  }
  delete outcome;
}

API_AVAILABLE(macos(13.5)) static NSString* AttachmentName(ASAuthorizationPublicKeyCredentialAttachment attachment) {
  return attachment == ASAuthorizationPublicKeyCredentialAttachmentCrossPlatform ? @"cross-platform" : @"platform";
}

@implementation YalqenPasskeyRequest

- (ASPresentationAnchor)presentationAnchorForAuthorizationController:(ASAuthorizationController*)controller {
  return self.window;
}

- (void)authorizationController:(ASAuthorizationController*)controller
    didCompleteWithAuthorization:(ASAuthorization*)authorization {
  Outcome* outcome = new Outcome();
  id credential = authorization.credential;
  if ([credential isKindOfClass:ASAuthorizationPlatformPublicKeyCredentialRegistration.class]) {
    ASAuthorizationPlatformPublicKeyCredentialRegistration* registration = credential;
    if (!registration.rawAttestationObject) {
      outcome->error = @"NotAllowedError";
      outcome->message = @"The authenticator returned no attestation object.";
    } else {
      outcome->result = @{
        @"credentialId" : registration.credentialID,
        @"clientDataJSON" : registration.rawClientDataJSON,
        @"attestationObject" : registration.rawAttestationObject,
        @"attachment" : AttachmentName(registration.attachment),
      };
    }
  } else if ([credential isKindOfClass:ASAuthorizationPlatformPublicKeyCredentialAssertion.class]) {
    ASAuthorizationPlatformPublicKeyCredentialAssertion* assertion = credential;
    NSMutableDictionary* result = [@{
      @"credentialId" : assertion.credentialID,
      @"clientDataJSON" : assertion.rawClientDataJSON,
      @"authenticatorData" : assertion.rawAuthenticatorData,
      @"signature" : assertion.signature,
      @"attachment" : AttachmentName(assertion.attachment),
    } mutableCopy];
    if (assertion.userID) result[@"userHandle"] = assertion.userID;
    outcome->result = result;
  } else if ([credential isKindOfClass:ASAuthorizationSecurityKeyPublicKeyCredentialRegistration.class]) {
    ASAuthorizationSecurityKeyPublicKeyCredentialRegistration* registration = credential;
    NSMutableDictionary* result = [@{
      @"credentialId" : registration.credentialID,
      @"clientDataJSON" : registration.rawClientDataJSON,
      @"attestationObject" : registration.rawAttestationObject ?: [NSData data],
      @"attachment" : @"cross-platform",
    } mutableCopy];
    if (@available(macOS 14.5, *)) result[@"transports"] = [registration.transports componentsJoinedByString:@","];
    outcome->result = result;
  } else if ([credential isKindOfClass:ASAuthorizationSecurityKeyPublicKeyCredentialAssertion.class]) {
    ASAuthorizationSecurityKeyPublicKeyCredentialAssertion* assertion = credential;
    NSMutableDictionary* result = [@{
      @"credentialId" : assertion.credentialID,
      @"clientDataJSON" : assertion.rawClientDataJSON,
      @"authenticatorData" : assertion.rawAuthenticatorData,
      @"signature" : assertion.signature,
      @"attachment" : @"cross-platform",
    } mutableCopy];
    if (assertion.userID.length) result[@"userHandle"] = assertion.userID;
    outcome->result = result;
  } else {
    outcome->error = @"NotAllowedError";
    outcome->message = @"The system returned an unexpected credential.";
  }
  [self finish:outcome];
}

- (void)authorizationController:(ASAuthorizationController*)controller didCompleteWithError:(NSError*)error {
  Outcome* outcome = new Outcome();
  // 1006 is ASAuthorizationErrorMatchedExcludedCredential (macOS 15): the authenticator already holds a passkey the
  // site excluded, which WebAuthn reports as InvalidStateError.
  outcome->error = error.code == 1006 ? @"InvalidStateError" : @"NotAllowedError";
  outcome->message = error.code == ASAuthorizationErrorCanceled
                         ? @"The operation either timed out or was not allowed."
                         : error.localizedDescription;
  [self finish:outcome];
}

- (void)finish:(Outcome*)outcome {
  napi_threadsafe_function done = self.done;
  self.done = nullptr;
  if (current == self) current = nil;
  if (!done) {
    delete outcome;
    return;
  }
  if (napi_call_threadsafe_function(done, outcome, napi_tsfn_nonblocking) != napi_ok) delete outcome;
  napi_release_threadsafe_function(done, napi_tsfn_release);
}

@end

static NSString* StringProperty(napi_env env, napi_value object, const char* key) {
  napi_value value;
  napi_valuetype type;
  if (napi_get_named_property(env, object, key, &value) != napi_ok || napi_typeof(env, value, &type) != napi_ok ||
      type != napi_string)
    return nil;
  size_t length = 0;
  napi_get_value_string_utf8(env, value, nullptr, 0, &length);
  NSMutableData* buffer = [NSMutableData dataWithLength:length + 1];
  napi_get_value_string_utf8(env, value, static_cast<char*>(buffer.mutableBytes), length + 1, &length);
  return [[NSString alloc] initWithBytes:buffer.bytes length:length encoding:NSUTF8StringEncoding];
}

static NSData* DataOf(napi_env env, napi_value value) {
  bool isBuffer = false;
  if (napi_is_buffer(env, value, &isBuffer) != napi_ok || !isBuffer) return nil;
  void* bytes = nullptr;
  size_t length = 0;
  napi_get_buffer_info(env, value, &bytes, &length);
  return [NSData dataWithBytes:bytes length:length];
}

static NSData* DataProperty(napi_env env, napi_value object, const char* key) {
  napi_value value;
  return napi_get_named_property(env, object, key, &value) == napi_ok ? DataOf(env, value) : nil;
}

static NSArray<NSData*>* DataListProperty(napi_env env, napi_value object, const char* key) {
  napi_value list;
  bool isArray = false;
  NSMutableArray<NSData*>* result = [NSMutableArray array];
  if (napi_get_named_property(env, object, key, &list) != napi_ok || napi_is_array(env, list, &isArray) != napi_ok ||
      !isArray)
    return result;
  uint32_t length = 0;
  napi_get_array_length(env, list, &length);
  for (uint32_t index = 0; index < length; index++) {
    napi_value item;
    napi_get_element(env, list, index, &item);
    if (NSData* data = DataOf(env, item)) [result addObject:data];
  }
  return result;
}

static NSArray<NSNumber*>* NumberListProperty(napi_env env, napi_value object, const char* key) {
  napi_value list;
  bool isArray = false;
  NSMutableArray<NSNumber*>* result = [NSMutableArray array];
  if (napi_get_named_property(env, object, key, &list) != napi_ok || napi_is_array(env, list, &isArray) != napi_ok ||
      !isArray)
    return result;
  uint32_t length = 0;
  napi_get_array_length(env, list, &length);
  for (uint32_t index = 0; index < length; index++) {
    napi_value item;
    int32_t number;
    if (napi_get_element(env, list, index, &item) == napi_ok && napi_get_value_int32(env, item, &number) == napi_ok)
      [result addObject:@(number)];
  }
  return result;
}

static napi_value JsBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

static bool HasBrowserEntitlement() {
  SecTaskRef task = SecTaskCreateFromSelf(kCFAllocatorDefault);
  if (!task) return false;
  CFTypeRef value = SecTaskCopyValueForEntitlement(task, (__bridge CFStringRef)kBrowserEntitlement, nullptr);
  CFRelease(task);
  bool granted = value && CFGetTypeID(value) == CFBooleanGetTypeID() && CFBooleanGetValue((CFBooleanRef)value);
  if (value) CFRelease(value);
  return granted;
}

static napi_value Available(napi_env env, napi_callback_info) {
  if (@available(macOS 13.5, *)) return JsBoolean(env, HasBrowserEntitlement());
  return JsBoolean(env, false);
}

// request(windowHandle, request, done): done(error, result) runs once on the main thread.
static napi_value Request(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3], name;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) {
    napi_throw_type_error(env, nullptr, "request(windowHandle, request, done)");
    return nullptr;
  }
  if (@available(macOS 13.5, *)) {
    if (current) {
      napi_throw_error(env, nullptr, "A passkey request is already showing");
      return nullptr;
    }
    NSData* handle = DataOf(env, args[0]);
    NSView* view = handle.length == sizeof(void*) ? *reinterpret_cast<NSView* __unsafe_unretained const*>(handle.bytes)
                                                  : nil;
    NSString* kind = StringProperty(env, args[1], "kind");
    NSString* rpId = StringProperty(env, args[1], "rpId");
    NSString* origin = StringProperty(env, args[1], "origin");
    NSString* userVerification = StringProperty(env, args[1], "userVerification") ?: @"preferred";
    NSData* challenge = DataProperty(env, args[1], "challenge");
    if (!view.window || !rpId || !origin || !challenge || !([kind isEqual:@"create"] || [kind isEqual:@"get"])) {
      napi_throw_type_error(env, nullptr, "Invalid passkey request");
      return nullptr;
    }

    ASPublicKeyCredentialClientData* clientData = [[ASPublicKeyCredentialClientData alloc] initWithChallenge:challenge
                                                                                                     origin:origin];
    // A frame on another site than the tab's says so in its client data, as WebAuthn asks.
    if (NSString* topOrigin = StringProperty(env, args[1], "topOrigin")) {
      clientData.topOrigin = topOrigin;
      clientData.crossOrigin = ASPublicKeyCredentialClientDataCrossOriginValueCrossOrigin;
    } else {
      clientData.crossOrigin = ASPublicKeyCredentialClientDataCrossOriginValueSameOriginWithAncestors;
    }
    NSString* attachment = StringProperty(env, args[1], "attachment");
    bool platform = ![attachment isEqual:@"cross-platform"];
    bool securityKey = ![attachment isEqual:@"platform"];
    NSMutableArray<ASAuthorizationRequest*>* requests = [NSMutableArray array];
    NSArray<NSData*>* credentialIds = DataListProperty(env, args[1], [kind isEqual:@"create"] ? "exclude" : "allow");
    ASAuthorizationPlatformPublicKeyCredentialProvider* provider =
        [[ASAuthorizationPlatformPublicKeyCredentialProvider alloc] initWithRelyingPartyIdentifier:rpId];
    NSMutableArray<ASAuthorizationPlatformPublicKeyCredentialDescriptor*>* descriptors = [NSMutableArray array];
    for (NSData* credentialId in credentialIds)
      [descriptors addObject:[[ASAuthorizationPlatformPublicKeyCredentialDescriptor alloc]
                                 initWithCredentialID:credentialId]];

    NSString* userName = StringProperty(env, args[1], "userName");
    NSData* userId = DataProperty(env, args[1], "userId");
    NSString* displayName = StringProperty(env, args[1], "userDisplayName") ?: userName;
    if ([kind isEqual:@"create"] && (!userName || !userId)) {
      napi_throw_type_error(env, nullptr, "Invalid passkey request");
      return nullptr;
    }
    if (platform && [kind isEqual:@"create"]) {
      ASAuthorizationPlatformPublicKeyCredentialRegistrationRequest* registration =
          [provider createCredentialRegistrationRequestWithClientData:clientData name:userName userID:userId];
      registration.displayName = displayName;
      registration.userVerificationPreference = userVerification;
      registration.excludedCredentials = descriptors;
      registration.shouldShowHybridTransport = YES;
      [requests addObject:registration];
    } else if (platform) {
      ASAuthorizationPlatformPublicKeyCredentialAssertionRequest* assertion =
          [provider createCredentialAssertionRequestWithClientData:clientData];
      assertion.userVerificationPreference = userVerification;
      assertion.allowedCredentials = descriptors;
      assertion.shouldShowHybridTransport = YES;
      [requests addObject:assertion];
    }
    if (@available(macOS 14.4, *)) {
      if (securityKey) {
        ASAuthorizationSecurityKeyPublicKeyCredentialProvider* keys =
            [[ASAuthorizationSecurityKeyPublicKeyCredentialProvider alloc] initWithRelyingPartyIdentifier:rpId];
        // Not ASAuthorizationAllSupportedPublicKeyCredentialDescriptorTransports(): its header has no extern "C", so
        // from Objective-C++ it links to a mangled name that does not exist.
        NSArray* transports = @[
          ASAuthorizationSecurityKeyPublicKeyCredentialDescriptorTransportUSB,
          ASAuthorizationSecurityKeyPublicKeyCredentialDescriptorTransportNFC,
          ASAuthorizationSecurityKeyPublicKeyCredentialDescriptorTransportBluetooth,
        ];
        NSMutableArray<ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor*>* keyDescriptors =
            [NSMutableArray array];
        for (NSData* credentialId in credentialIds)
          [keyDescriptors addObject:[[ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor alloc]
                                        initWithCredentialID:credentialId
                                                  transports:transports]];
        if ([kind isEqual:@"create"]) {
          ASAuthorizationSecurityKeyPublicKeyCredentialRegistrationRequest* registration =
              [keys createCredentialRegistrationRequestWithClientData:clientData
                                                          displayName:displayName
                                                                 name:userName
                                                               userID:userId];
          NSMutableArray<ASAuthorizationPublicKeyCredentialParameters*>* parameters = [NSMutableArray array];
          for (NSNumber* algorithm in NumberListProperty(env, args[1], "algorithms"))
            [parameters addObject:[[ASAuthorizationPublicKeyCredentialParameters alloc]
                                      initWithAlgorithm:algorithm.integerValue]];
          registration.credentialParameters = parameters;
          registration.excludedCredentials = keyDescriptors;
          registration.userVerificationPreference = userVerification;
          registration.residentKeyPreference = StringProperty(env, args[1], "residentKey") ?: @"discouraged";
          if (NSString* attestation = StringProperty(env, args[1], "attestation"))
            registration.attestationPreference = attestation;
          [requests addObject:registration];
        } else {
          ASAuthorizationSecurityKeyPublicKeyCredentialAssertionRequest* assertion =
              [keys createCredentialAssertionRequestWithClientData:clientData];
          assertion.allowedCredentials = keyDescriptors;
          assertion.userVerificationPreference = userVerification;
          [requests addObject:assertion];
        }
      }
    }
    if (!requests.count) {
      napi_throw_error(env, nullptr, "No authenticator can serve this request");
      return nullptr;
    }

    YalqenPasskeyRequest* pending = [YalqenPasskeyRequest new];
    napi_threadsafe_function done;
    napi_create_string_utf8(env, "system-passkeys", NAPI_AUTO_LENGTH, &name);
    if (napi_create_threadsafe_function(env, args[2], nullptr, name, 0, 1, nullptr, nullptr, nullptr, Deliver, &done) !=
        napi_ok) {
      napi_throw_error(env, nullptr, "Could not start the passkey request");
      return nullptr;
    }
    pending.done = done;
    pending.window = view.window;
    pending.controller = [[ASAuthorizationController alloc] initWithAuthorizationRequests:requests];
    pending.controller.delegate = pending;
    pending.controller.presentationContextProvider = pending;
    current = pending;
    [pending.controller performRequests];
    return nullptr;
  }
  napi_throw_error(env, nullptr, "System passkeys need macOS 13.5 or later");
  return nullptr;
}

// listCredentials(rpId, ask, done): done(null, [{id, userHandle, name, provider}]) with the passkeys on this Mac and in
// credential provider extensions for rpId, for passkey autofill. With ask, macOS asks the user once whether the browser
// may list them; until they agree, or if they refuse, the list is empty.
static napi_value ListCredentials(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3], name;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  napi_threadsafe_function done;
  napi_create_string_utf8(env, "system-passkeys-list", NAPI_AUTO_LENGTH, &name);
  bool ask = false;
  if (argc == 3) napi_get_value_bool(env, args[1], &ask);
  napi_valuetype type;
  NSString* rpId = argc == 3 && napi_typeof(env, args[0], &type) == napi_ok && type == napi_string
                       ? ({
                           size_t length = 0;
                           char buffer[512];
                           napi_get_value_string_utf8(env, args[0], buffer, sizeof buffer, &length);
                           [[NSString alloc] initWithBytes:buffer length:length encoding:NSUTF8StringEncoding];
                         })
                       : nil;
  if (!rpId || napi_create_threadsafe_function(env, args[2], nullptr, name, 0, 1, nullptr, nullptr, nullptr, Deliver,
                                               &done) != napi_ok) {
    napi_throw_type_error(env, nullptr, "listCredentials(rpId, ask, done)");
    return nullptr;
  }
  auto reply = [done](NSArray<NSDictionary<NSString*, id>*>* list) {
    Outcome* outcome = new Outcome();
    outcome->list = list;
    if (napi_call_threadsafe_function(done, outcome, napi_tsfn_nonblocking) != napi_ok) delete outcome;
    napi_release_threadsafe_function(done, napi_tsfn_release);
  };
  if (@available(macOS 13.5, *)) {
    if (!HasBrowserEntitlement()) {
      reply(@[]);
      return nullptr;
    }
    ASAuthorizationWebBrowserPublicKeyCredentialManager* manager = [ASAuthorizationWebBrowserPublicKeyCredentialManager new];
    void (^list)(void) = ^{
      [manager platformCredentialsForRelyingParty:rpId
                                completionHandler:^(NSArray<ASAuthorizationWebBrowserPlatformPublicKeyCredential*>* found) {
                                  NSMutableArray* result = [NSMutableArray array];
                                  for (ASAuthorizationWebBrowserPlatformPublicKeyCredential* credential in found) {
                                    NSMutableDictionary* entry = [@{
                                      @"id" : credential.credentialID,
                                      @"userHandle" : credential.userHandle,
                                      @"name" : credential.name ?: @"",
                                    } mutableCopy];
                                    if (@available(macOS 14.0, *)) entry[@"provider"] = credential.providerName ?: @"";
                                    [result addObject:entry];
                                  }
                                  reply(result);
                                }];
    };
    auto state = manager.authorizationStateForPlatformCredentials;
    if (state == ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateAuthorized) {
      list();
    } else if (ask && state == ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateNotDetermined) {
      [manager requestAuthorizationForPublicKeyCredentials:^(
                   ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationState answer) {
        if (answer == ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateAuthorized)
          list();
        else
          reply(@[]);
      }];
    } else {
      reply(@[]);
    }
    return nullptr;
  }
  reply(@[]);
  return nullptr;
}

// Cancelling makes the controller report ASAuthorizationErrorCanceled, which finishes the request.
static napi_value Cancel(napi_env env, napi_callback_info) {
  if (@available(macOS 13.5, *)) [current.controller cancel];
  return nullptr;
}

NAPI_MODULE_INIT() {
  napi_value available, request, cancel, listCredentials;
  napi_create_function(env, "available", NAPI_AUTO_LENGTH, Available, nullptr, &available);
  napi_create_function(env, "request", NAPI_AUTO_LENGTH, Request, nullptr, &request);
  napi_create_function(env, "cancel", NAPI_AUTO_LENGTH, Cancel, nullptr, &cancel);
  napi_set_named_property(env, exports, "available", available);
  napi_set_named_property(env, exports, "request", request);
  napi_set_named_property(env, exports, "cancel", cancel);
  napi_create_function(env, "listCredentials", NAPI_AUTO_LENGTH, ListCredentials, nullptr, &listCredentials);
  napi_set_named_property(env, exports, "listCredentials", listCredentials);
  return exports;
}
