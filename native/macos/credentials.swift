// The signed Suzu parent sends one operation over anonymous pipes. No API
// credential, endpoint, or master key goes into command-line arguments.
import Foundation
import Security
import CryptoKit
import Darwin

private let flags = SecCSFlags(rawValue: 0)
private func authorizedParent() -> Bool {
    let pid = getppid()
    guard pid > 1 else { return false }
    var live: SecCode?
    var signed: SecStaticCode?
    var rule: SecRequirement?
    var location: CFURL?
    let identity = #"identifier "local.suzu.desktop" and certificate root = H"e55820ab161dd0dd82f06c6d5aa981e723d56a4e""#
    let attrs = [kSecGuestAttributePid as String: NSNumber(value: pid)]
    guard SecRequirementCreateWithString(identity as CFString, flags, &rule) == errSecSuccess,
          let requirement = rule,
          SecCodeCopyGuestWithAttributes(nil, attrs as CFDictionary, flags, &live) == errSecSuccess,
          let parent = live,
          SecCodeCheckValidity(parent, flags, requirement) == errSecSuccess,
          SecCodeCopyStaticCode(parent, flags, &signed) == errSecSuccess,
          let app = signed,
          SecCodeCopyPath(app, flags, &location) == errSecSuccess,
          let url = location else { return false }
    let file = (url as URL).appendingPathComponent("Contents/Resources/integrations/suzu-credentials")
    guard let executable = Bundle.main.executableURL,
          file.resolvingSymlinksInPath().path == executable.resolvingSymlinksInPath().path else { return false }
    return SecStaticCodeCheckValidity(app, flags, requirement) == errSecSuccess && getppid() == pid
}

private func loadKey(create: Bool) -> SymmetricKey? {
    var item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Suzu Desktop Credentials",
        kSecAttrAccount as String: "local.suzu.desktop.v1",
        kSecReturnData as String: true
    ]
    var stored: CFTypeRef?
    let status = SecItemCopyMatching(item as CFDictionary, &stored)
    if status == errSecSuccess, let bytes = stored as? Data, bytes.count == 32 {
        return SymmetricKey(data: bytes)
    }
    // A locked or deleted item must never be silently replaced on a read.
    guard create && status == errSecItemNotFound else { return nil }
    let key = SymmetricKey(size: .bits256)
    item.removeValue(forKey: kSecReturnData as String)
    item[kSecValueData as String] = key.withUnsafeBytes { Data($0) }
    let added = SecItemAdd(item as CFDictionary, nil)
    if added == errSecDuplicateItem { return loadKey(create: false) }
    return added == errSecSuccess ? key : nil
}

private struct Request: Decodable {
    let action: String
    let binding: String
    let data: Data
}

guard authorizedParent() else { exit(70) }
let input = FileHandle.standardInput.readDataToEndOfFile()
guard input.count <= 65536, let request = try? JSONDecoder().decode(Request.self, from: input),
      !request.data.isEmpty, !request.binding.isEmpty, request.binding.utf8.count <= 4096,
      request.action == "seal" || request.action == "open" else { exit(71) }
guard let key = loadKey(create: request.action == "seal") else { exit(72) }
let context = Data(("suzu.credentials.v1:" + request.binding).utf8)
do {
    let result: Data
    if request.action == "seal" {
        let box = try AES.GCM.seal(request.data, using: key, authenticating: context)
        guard let bytes = box.combined else { exit(73) }
        result = bytes
    } else {
        let box = try AES.GCM.SealedBox(combined: request.data)
        result = try AES.GCM.open(box, using: key, authenticating: context)
    }
    guard getppid() > 1 else { exit(74) }
    FileHandle.standardOutput.write(result)
} catch {
    exit(73)
}
