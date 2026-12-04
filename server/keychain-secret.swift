import Foundation
import Security
import Darwin

let arguments = CommandLine.arguments
guard arguments.count == 4 else { exit(1) }
let service = arguments[1]
let account = arguments[2]
let operation = arguments[3]
var query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account
]

if operation == "lookup" {
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { exit(2) }
    guard status == errSecSuccess, let data = result as? Data else {
        fputs("Keychain lookup failed: \(status)\n", stderr)
        exit(1)
    }
    FileHandle.standardOutput.write(data)
} else if operation == "store" {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count == 32 else { exit(1) }
    query[kSecValueData as String] = data
    query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem { exit(3) }
    guard status == errSecSuccess else {
        fputs("Keychain store failed: \(status)\n", stderr)
        exit(1)
    }
} else {
    exit(1)
}
