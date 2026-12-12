// Optional Mac-only Node-API binding. Exactly one service, no listing, updates
// or deletion. Keys pass between Security.framework and Node in this process.
#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#include <node_api.h>

static napi_value fail(napi_env env, const char *code) {
  napi_throw_error(env, code, "EnvShield Keychain operation failed");
  return NULL;
}

static napi_value accessItem(napi_env env, napi_callback_info info, bool add) {
  @autoreleasepool {
    napi_value argv[3], result;
    size_t argc = 3, length = 0;
    char account[41];
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok ||
        argc != (add ? 2 : 1) ||
        napi_get_value_string_utf8(env, argv[0], NULL, 0, &length) != napi_ok ||
        length < 1 || length >= sizeof(account) ||
        napi_get_value_string_utf8(env, argv[0], account, sizeof(account), NULL) != napi_ok)
      return fail(env, "invalid_keychain_alias");
    for (size_t i = 0; i < length; ++i) {
      char c = account[i];
      if (!(c >= 'a' && c <= 'z') && !(i && ((c >= '0' && c <= '9') || c == '-')))
        return fail(env, "invalid_keychain_alias");
    }
    void *bytes = NULL;
    bool isBuffer = false;
    if (add && (napi_is_buffer(env, argv[1], &isBuffer) != napi_ok || !isBuffer ||
                napi_get_buffer_info(env, argv[1], &bytes, &length) != napi_ok ||
                length != 32 || !bytes))
      return fail(env, "invalid_master_key");

    // A command-line installation uses the default file-based keychain.
    // Pin reads to the same keychain as writes, never the whole search list.
    SecKeychainRef ref = NULL;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    OSStatus status = SecKeychainCopyDefault(&ref);
#pragma clang diagnostic pop
    if (status != errSecSuccess || !ref) return fail(env, "keychain_unavailable");
    id keychain = CFBridgingRelease(ref);
    LAContext *context = [[LAContext alloc] init];
    context.interactionNotAllowed = YES;
    NSMutableDictionary *query = [@{
      (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService: @"com.ujjawalbansal.envshield.master.v1",
      (__bridge id)kSecAttrAccount: [NSString stringWithUTF8String:account],
      (__bridge id)kSecUseAuthenticationContext: context,
    } mutableCopy];

    CFTypeRef raw = NULL;
    if (add) {
      query[(__bridge id)kSecUseKeychain] = keychain;
      query[(__bridge id)kSecValueData] = [NSData dataWithBytes:bytes length:32];
      status = SecItemAdd((__bridge CFDictionaryRef)query, NULL);
    } else {
      query[(__bridge id)kSecMatchSearchList] = @[keychain];
      query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
      query[(__bridge id)kSecReturnData] = @YES;
      status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &raw);
    }
    NSData *data = CFBridgingRelease(raw);
    if (status == errSecDuplicateItem) return fail(env, "keychain_item_exists");
    if (status == errSecItemNotFound) return fail(env, "keychain_item_missing");
    if (status == errSecInteractionNotAllowed || status == errSecAuthFailed ||
        status == errSecUserCanceled) return fail(env, "keychain_access_denied");
    if (status != errSecSuccess) return fail(env, "keychain_unavailable");
    if (add) {
      if (napi_get_undefined(env, &result) != napi_ok) return fail(env, "keychain_unavailable");
    } else {
      if (![data isKindOfClass:[NSData class]] || data.length != 32)
        return fail(env, "invalid_master_key");
      if (napi_create_buffer_copy(env, 32, data.bytes, NULL, &result) != napi_ok)
        return fail(env, "keychain_unavailable");
    }
    return result;
  }
}

static napi_value addItem(napi_env env, napi_callback_info info) {
  return accessItem(env, info, true);
}
static napi_value readItem(napi_env env, napi_callback_info info) {
  return accessItem(env, info, false);
}

NAPI_MODULE_INIT() {
  napi_property_descriptor methods[] = {
    { .utf8name = "add", .method = addItem },
    { .utf8name = "read", .method = readItem },
  };
  if (napi_define_properties(env, exports, 2, methods) != napi_ok)
    return fail(env, "keychain_unavailable");
  return exports;
}
