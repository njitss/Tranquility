import AVFAudio
import AVFoundation
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Speech

let copyKeyCode: CGKeyCode = 0x08 // kVK_ANSI_C
let pasteKeyCode: CGKeyCode = 0x09 // kVK_ANSI_V
let fnKeyCode: CGKeyCode = 0x3F // kVK_Function
let kAXManualAccessibilityAttribute = "AXManualAccessibility"
let helperProtocolVersion = 1
let maxProtocolLineBytes = 64 * 1024
let injectionSettleMicroseconds: useconds_t = 250_000

func isFnDown(_ flags: CGEventFlags) -> Bool {
    if flags.contains(.maskSecondaryFn) {
        return true
    }
    // macOS 27 can deliver Fn flagsChanged events without the function modifier flag.
    return CGEventSource.keyState(.hidSystemState, key: fnKeyCode)
}

private let stdoutWriteLock = NSLock()

func emitJSON(_ object: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(object),
          let data = try? JSONSerialization.data(withJSONObject: object, options: []) else {
        return
    }
    var line = data
    line.append(0x0A)
    stdoutWriteLock.lock()
    defer { stdoutWriteLock.unlock() }
    FileHandle.standardOutput.write(line)
}

func logDiagnostic(_ message: String) {
    let bounded = String(message.prefix(500))
    if let data = "tranquility-helper: \(bounded)\n".data(using: .utf8) {
        FileHandle.standardError.write(data)
    }
}

func emitHotkeyError(_ reason: String) -> Never {
    emitJSON(["type": "error", "reason": reason])
    exit(1)
}

// MARK: - Hotkey mode

struct ReleaseBinding {
    let action: String
    let keyCode: CGKeyCode
    let requiredFlags: CGEventFlags
}

struct HotkeyConfig {
    let fnActions: [String]
    let releaseBindings: [ReleaseBinding]
}

final class HotkeyController {
    private let fnActions: [String]
    private let releaseBindings: [ReleaseBinding]
    private var chordDown = false
    private var activeReleaseBindings: Set<Int> = []
    var tapPort: CFMachPort?

    init(config: HotkeyConfig) {
        self.fnActions = config.fnActions
        self.releaseBindings = config.releaseBindings
    }

    func handle(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tapPort {
                CGEvent.tapEnable(tap: tapPort, enable: true)
            }
            return
        }
        switch type {
        case .flagsChanged:
            let flags = event.flags
            let bothDown = flags.contains(.maskAlternate) && isFnDown(flags)
            if bothDown {
                if !chordDown {
                    chordDown = true
                    for action in fnActions {
                        emitJSON(["type": "hotkey", "action": action])
                    }
                }
            } else if chordDown {
                chordDown = false
                for action in fnActions {
                    emitJSON(["type": "hotkey-up", "action": action])
                }
            }
        case .keyDown:
            guard !releaseBindings.isEmpty else {
                return
            }
            let keyCode = CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode))
            let flags = event.flags
            for (index, binding) in releaseBindings.enumerated()
                where binding.keyCode == keyCode && flags.isSuperset(of: binding.requiredFlags)
            {
                activeReleaseBindings.insert(index)
            }
        case .keyUp:
            guard !releaseBindings.isEmpty else {
                return
            }
            let keyCode = CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode))
            let matching = activeReleaseBindings.filter { releaseBindings[$0].keyCode == keyCode }
            for index in matching {
                activeReleaseBindings.remove(index)
                emitJSON(["type": "hotkey-up", "action": releaseBindings[index].action])
            }
        default:
            return
        }
    }
}

private func hotkeyTapCallback(
    proxy: CGEventTapProxy,
    type: CGEventType,
    event: CGEvent,
    userInfo: UnsafeMutableRawPointer?
) -> Unmanaged<CGEvent>? {
    guard let userInfo else {
        return Unmanaged.passUnretained(event)
    }
    let controller = Unmanaged<HotkeyController>.fromOpaque(userInfo).takeUnretainedValue()
    controller.handle(type: type, event: event)
    return Unmanaged.passUnretained(event)
}

func isSupportedOptionFnAccelerator(_ accelerator: String) -> Bool {
    let tokens = accelerator
        .split(separator: "+")
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        .filter { !$0.isEmpty }
    guard tokens.count == 2 else {
        return false
    }
    let hasFn = tokens.contains("fn")
    let hasOption = tokens.contains("option") || tokens.contains("alt")
    return hasFn && hasOption
}

func modifierFlag(for token: String) -> CGEventFlags? {
    switch token {
    case "option", "alt":
        return .maskAlternate
    case "command", "cmd":
        return .maskCommand
    case "control", "ctrl":
        return .maskControl
    case "shift":
        return .maskShift
    default:
        return nil
    }
}

func keyCode(for token: String) -> CGKeyCode? {
    switch token {
    case "a": return 0x00
    case "s": return 0x01
    case "d": return 0x02
    case "f": return 0x03
    case "h": return 0x04
    case "g": return 0x05
    case "z": return 0x06
    case "x": return 0x07
    case "c": return 0x08
    case "v": return 0x09
    case "b": return 0x0B
    case "q": return 0x0C
    case "w": return 0x0D
    case "e": return 0x0E
    case "r": return 0x0F
    case "y": return 0x10
    case "t": return 0x11
    case "1": return 0x12
    case "2": return 0x13
    case "3": return 0x14
    case "4": return 0x15
    case "6": return 0x16
    case "5": return 0x17
    case "=": return 0x18
    case "9": return 0x19
    case "7": return 0x1A
    case "-": return 0x1B
    case "8": return 0x1C
    case "0": return 0x1D
    case "]": return 0x1E
    case "o": return 0x1F
    case "u": return 0x20
    case "[": return 0x21
    case "i": return 0x22
    case "p": return 0x23
    case "return", "enter": return 0x24
    case "l": return 0x25
    case "j": return 0x26
    case "'": return 0x27
    case "k": return 0x28
    case ";": return 0x29
    case "\\": return 0x2A
    case ",": return 0x2B
    case "/": return 0x2C
    case "n": return 0x2D
    case "m": return 0x2E
    case ".": return 0x2F
    case "tab": return 0x30
    case "space": return 0x31
    case "delete", "backspace": return 0x33
    case "escape", "esc": return 0x35
    case "f1": return 0x7A
    case "f2": return 0x78
    case "f3": return 0x63
    case "f4": return 0x76
    case "f5": return 0x60
    case "f6": return 0x61
    case "f7": return 0x62
    case "f8": return 0x64
    case "f9": return 0x65
    case "f10": return 0x6D
    case "f11": return 0x67
    case "f12": return 0x6F
    case "left": return 0x7B
    case "right": return 0x7C
    case "down": return 0x7D
    case "up": return 0x7E
    default: return nil
    }
}

func parseOrdinaryBinding(action: String, accelerator: String) -> ReleaseBinding? {
    let tokens = accelerator
        .split(separator: "+")
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        .filter { !$0.isEmpty }
    guard !tokens.isEmpty else {
        return nil
    }
    var requiredFlags: CGEventFlags = []
    var code: CGKeyCode?
    for token in tokens {
        if let flag = modifierFlag(for: token) {
            requiredFlags.insert(flag)
        } else if let key = keyCode(for: token) {
            guard code == nil else {
                return nil
            }
            code = key
        } else {
            return nil
        }
    }
    guard let keyCode = code else {
        return nil
    }
    return ReleaseBinding(action: action, keyCode: keyCode, requiredFlags: requiredFlags)
}

func parseHotkeyConfig(_ args: [String]) -> HotkeyConfig? {
    var fnActions: [String] = []
    var releaseBindings: [ReleaseBinding] = []
    var index = 0
    while index < args.count {
        let flag = args[index]
        if (flag == "--binding" || flag == "--release-binding"), index + 1 < args.count {
            let spec = args[index + 1]
            let parts = spec.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2, !parts[0].isEmpty else {
                return nil
            }
            let action = String(parts[0])
            let accelerator = String(parts[1])
            if flag == "--binding" {
                guard isSupportedOptionFnAccelerator(accelerator) else {
                    return nil
                }
                if !fnActions.contains(action) {
                    fnActions.append(action)
                }
            } else {
                guard let binding = parseOrdinaryBinding(action: action, accelerator: accelerator)
                else {
                    return nil
                }
                let duplicate = releaseBindings.contains {
                    $0.action == binding.action
                        && $0.keyCode == binding.keyCode
                        && $0.requiredFlags == binding.requiredFlags
                }
                if !duplicate {
                    releaseBindings.append(binding)
                }
            }
            index += 2
        } else {
            index += 1
        }
    }
    guard !fnActions.isEmpty || !releaseBindings.isEmpty else {
        return nil
    }
    return HotkeyConfig(fnActions: fnActions, releaseBindings: releaseBindings)
}

func runHotkeys(_ args: [String]) -> Never {
    guard let config = parseHotkeyConfig(args) else {
        emitHotkeyError("unsupported-fn")
    }
    guard CGPreflightListenEventAccess() else {
        emitHotkeyError("input-monitoring")
    }

    let controller = HotkeyController(config: config)
    var maskBits = UInt64(1) << CGEventType.flagsChanged.rawValue
    if !config.releaseBindings.isEmpty {
        maskBits |= UInt64(1) << CGEventType.keyDown.rawValue
        maskBits |= UInt64(1) << CGEventType.keyUp.rawValue
    }
    let mask = CGEventMask(maskBits)
    guard let tapPort = CGEvent.tapCreate(
        tap: .cgSessionEventTap,
        place: .headInsertEventTap,
        options: .listenOnly,
        eventsOfInterest: mask,
        callback: hotkeyTapCallback,
        userInfo: Unmanaged.passUnretained(controller).toOpaque()
    ) else {
        emitHotkeyError("input-monitoring")
    }
    controller.tapPort = tapPort

    guard let runLoopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tapPort, 0) else {
        emitHotkeyError("helper-unavailable")
    }
    CFRunLoopAddSource(CFRunLoopGetCurrent(), runLoopSource, .commonModes)
    CGEvent.tapEnable(tap: tapPort, enable: true)

    var signalSources: [DispatchSourceSignal] = []
    for sig in [SIGTERM, SIGINT] {
        signal(sig, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler {
            exit(0)
        }
        source.resume()
        signalSources.append(source)
    }

    Thread.detachNewThread {
        while true {
            let data = FileHandle.standardInput.availableData
            if data.isEmpty {
                exit(0)
            }
        }
    }

    emitJSON(["type": "ready"])

    withExtendedLifetime((controller, runLoopSource, signalSources)) {
        CFRunLoopRun()
    }
    exit(0)
}

// MARK: - Check mode

func runCheck() -> Never {
    emitJSON([
        "accessibility": AXIsProcessTrusted(),
        "inputMonitoring": CGPreflightListenEventAccess(),
        "postEvent": CGPreflightPostEventAccess(),
    ])
    exit(0)
}

// MARK: - Capture mode

func copyAXValue(_ element: AXUIElement, _ attribute: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let error = AXUIElementCopyAttributeValue(element, attribute as CFString, &value)
    guard error == .success else {
        return nil
    }
    return value
}

func copyAXElement(_ element: AXUIElement, _ attribute: String) -> AXUIElement? {
    guard let value = copyAXValue(element, attribute),
          CFGetTypeID(value) == AXUIElementGetTypeID() else {
        return nil
    }
    return unsafeBitCast(value, to: AXUIElement.self)
}

func copyAXString(_ element: AXUIElement, _ attribute: String) -> String? {
    guard let value = copyAXValue(element, attribute) else {
        return nil
    }
    if let string = value as? String {
        return string
    }
    if let attributed = value as? NSAttributedString {
        return attributed.string
    }
    return nil
}

func readSelectedText(from element: AXUIElement) -> String? {
    if let direct = copyAXString(element, kAXSelectedTextAttribute), !direct.isEmpty {
        return direct
    }
    guard let rangeValue = copyAXValue(element, kAXSelectedTextRangeAttribute),
          CFGetTypeID(rangeValue) == AXValueGetTypeID() else {
        return nil
    }
    let axRange = unsafeBitCast(rangeValue, to: AXValue.self)
    var range = CFRange(location: 0, length: 0)
    guard AXValueGetValue(axRange, .cfRange, &range), range.length > 0 else {
        return nil
    }
    var textValue: CFTypeRef?
    let error = AXUIElementCopyParameterizedAttributeValue(
        element,
        kAXStringForRangeParameterizedAttribute as CFString,
        axRange,
        &textValue
    )
    guard error == .success,
          let value = textValue,
          let text = value as? String,
          !text.isEmpty else {
        return nil
    }
    return text
}

func frontmostApplicationElement() -> AXUIElement? {
    guard let app = NSWorkspace.shared.frontmostApplication else {
        return nil
    }
    return AXUIElementCreateApplication(app.processIdentifier)
}

func captureViaAXOnce() -> String? {
    let systemWide = AXUIElementCreateSystemWide()
    if let focused = copyAXElement(systemWide, kAXFocusedUIElementAttribute as String),
       let text = readSelectedText(from: focused),
       !text.isEmpty {
        return text
    }
    if let app = frontmostApplicationElement() {
        if let focused = copyAXElement(app, kAXFocusedUIElementAttribute as String),
           let text = readSelectedText(from: focused),
           !text.isEmpty {
            return text
        }
    }
    return nil
}

func captureViaAXWithElectronRetry() -> String? {
    if let text = captureViaAXOnce() {
        return text
    }
    guard let app = frontmostApplicationElement() else {
        return nil
    }
    AXUIElementSetAttributeValue(
        app,
        kAXManualAccessibilityAttribute as CFString,
        kCFBooleanTrue
    )
    for _ in 0..<2 {
        usleep(15_000)
        if let text = captureViaAXOnce(), !text.isEmpty {
            return text
        }
    }
    return nil
}

func waitForOptionAndFnRelease(timeoutMs: Int = 150) {
    let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000.0)
    while Date() < deadline {
        let flags = CGEventSource.flagsState(.combinedSessionState)
        let held = flags.contains(.maskAlternate) || isFnDown(flags)
        if !held {
            return
        }
        usleep(5_000)
    }
}

struct SavedPasteboardItem {
    let entries: [(NSPasteboard.PasteboardType, Data)]
}

func snapshotPasteboard(_ pasteboard: NSPasteboard) -> [SavedPasteboardItem] {
    guard let items = pasteboard.pasteboardItems else {
        return []
    }
    return items.map { item in
        var entries: [(NSPasteboard.PasteboardType, Data)] = []
        for type in item.types {
            if let data = item.data(forType: type) {
                entries.append((type, data))
            }
        }
        return SavedPasteboardItem(entries: entries)
    }
}

func restorePasteboard(_ pasteboard: NSPasteboard, items: [SavedPasteboardItem]) {
    _ = pasteboard.clearContents()
    guard !items.isEmpty else {
        return
    }
    let restoredItems: [NSPasteboardItem] = items.map { saved in
        let item = NSPasteboardItem()
        for (type, data) in saved.entries {
            item.setData(data, forType: type)
        }
        return item
    }
    _ = pasteboard.writeObjects(restoredItems)
}

var captureTerminateRequested: sig_atomic_t = 0

func requestCaptureTerminate(_: Int32) {
    captureTerminateRequested = 1
}

func runCapture() -> Never {
    let accessibility = AXIsProcessTrusted()
    if accessibility, let text = captureViaAXWithElectronRetry(), !text.isEmpty {
        emitJSON(["status": "ok", "text": text])
        exit(0)
    }

    let postEvent = CGPreflightPostEventAccess()
    if !postEvent {
        var missing = ["post-event"]
        if !accessibility {
            missing.insert("accessibility", at: 0)
        }
        emitJSON(["status": "permission-denied", "missing": missing])
        exit(0)
    }

    waitForOptionAndFnRelease()

    let pasteboard = NSPasteboard.general
    let savedItems = snapshotPasteboard(pasteboard)
    let initialChangeCount = pasteboard.changeCount

    guard let source = CGEventSource(stateID: .privateState) else {
        emitJSON(["status": "capture-failed", "message": "Unable to create a private event source."])
        exit(0)
    }
    guard let keyDown = CGEvent(keyboardEventSource: source, virtualKey: copyKeyCode, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: source, virtualKey: copyKeyCode, keyDown: false) else {
        emitJSON(["status": "capture-failed", "message": "Unable to create copy events."])
        exit(0)
    }

    // Defer SIGTERM/SIGINT until after the pasteboard restore completes whenever Cmd+C is posted.
    captureTerminateRequested = 0
    signal(SIGTERM, requestCaptureTerminate)
    signal(SIGINT, requestCaptureTerminate)
    if captureTerminateRequested != 0 {
        exit(0)
    }

    keyDown.flags = .maskCommand
    keyUp.flags = .maskCommand
    keyDown.post(tap: .cghidEventTap)
    keyUp.post(tap: .cghidEventTap)

    var changed = false
    let deadline = Date().addingTimeInterval(0.15)
    while Date() < deadline {
        if pasteboard.changeCount != initialChangeCount {
            changed = true
            break
        }
        usleep(10_000)
    }

    if changed {
        let copiedText = pasteboard.string(forType: .string)
        restorePasteboard(pasteboard, items: savedItems)
        if captureTerminateRequested != 0 {
            exit(0)
        }
        if let text = copiedText, !text.isEmpty {
            emitJSON(["status": "ok", "text": text])
        } else {
            emitJSON(["status": "no-selection"])
        }
    } else {
        if captureTerminateRequested != 0 {
            exit(0)
        }
        emitJSON(["status": "no-selection"])
    }
    exit(0)
}


// MARK: - Dictation / injection protocol (NDJSON)

struct ProtocolCommand: Decodable {
    let type: String
    let protocolVersion: Int?
    let sessionId: String?
    let locale: String?
    let text: String?
}

func decodeProtocolCommand(_ line: String) -> ProtocolCommand? {
    guard let data = line.data(using: .utf8) else {
        return nil
    }
    return try? JSONDecoder().decode(ProtocolCommand.self, from: data)
}

func startStdinLineReader(
    onLine: @escaping (String) -> Void,
    onEOF: @escaping () -> Void,
    onOversized: (() -> Void)? = nil
) {
    Thread.detachNewThread {
        var buffer = Data()
        var discarding = false
        var reportedOversized = false
        while true {
            let data = FileHandle.standardInput.availableData
            if data.isEmpty {
                DispatchQueue.main.async { onEOF() }
                return
            }
            var cursor = data.startIndex
            while cursor < data.endIndex {
                if discarding {
                    if let newline = data[cursor...].firstIndex(of: 0x0A) {
                        discarding = false
                        reportedOversized = false
                        cursor = data.index(after: newline)
                    } else {
                        cursor = data.endIndex
                    }
                    continue
                }
                if let newline = data[cursor...].firstIndex(of: 0x0A) {
                    buffer.append(data[cursor..<newline])
                    let lineData = buffer
                    buffer.removeAll(keepingCapacity: true)
                    cursor = data.index(after: newline)
                    if lineData.count > maxProtocolLineBytes {
                        if !reportedOversized {
                            reportedOversized = true
                            DispatchQueue.main.async { onOversized?() }
                        }
                        continue
                    }
                    guard let line = String(data: lineData, encoding: .utf8) else {
                        DispatchQueue.main.async { onOversized?() }
                        continue
                    }
                    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty {
                        DispatchQueue.main.async { onLine(trimmed) }
                    }
                } else {
                    buffer.append(data[cursor..<data.endIndex])
                    if buffer.count > maxProtocolLineBytes {
                        buffer.removeAll(keepingCapacity: true)
                        discarding = true
                        if !reportedOversized {
                            reportedOversized = true
                            DispatchQueue.main.async { onOversized?() }
                        }
                    }
                    cursor = data.endIndex
                }
            }
        }
    }
}

func bcp47Identifier(for locale: Locale) -> String {
    if #available(macOS 13.0, *) {
        return locale.identifier(.bcp47)
    }
    return locale.identifier.replacingOccurrences(of: "_", with: "-")
}

func requestedLocale(for raw: String) -> Locale {
    if raw == "auto" || raw.isEmpty {
        return Locale.current
    }
    return Locale(identifier: raw)
}

func localeLanguageCode(_ locale: Locale) -> String {
    return (locale.languageCode ?? "").lowercased()
}

func sameLanguage(_ a: Locale, _ b: Locale) -> Bool {
    let left = localeLanguageCode(a)
    let right = localeLanguageCode(b)
    return !left.isEmpty && left == right
}

func localeLabel(for locale: Locale) -> String {
    let id = bcp47Identifier(for: locale)
    let display = Locale.current.localizedString(forIdentifier: id)
    if let display, !display.isEmpty {
        return display
    }
    return id
}

func microphoneAuthorizationStatus() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized:
        return "granted"
    case .denied:
        return "denied"
    case .restricted:
        return "restricted"
    case .notDetermined:
        return "prompt"
    @unknown default:
        return "prompt"
    }
}

func speechRecognitionAuthorizationStatus() -> String {
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized:
        return "granted"
    case .denied:
        return "denied"
    case .restricted:
        return "restricted"
    case .notDetermined:
        return "prompt"
    @unknown default:
        return "prompt"
    }
}

func mapAuthorizationResult(_ status: SFSpeechRecognizerAuthorizationStatus) -> String {
    switch status {
    case .authorized:
        return "granted"
    case .denied, .restricted:
        return "denied"
    case .notDetermined:
        return "denied"
    @unknown default:
        return "denied"
    }
}

struct FallbackResolution {
    let recognizer: SFSpeechRecognizer?
    let locale: Locale?
    let available: Bool
    let onDevice: Bool
    let supportedLanguages: [[String: Any]]
}

func chooseFallbackRecognizer(requested: Locale) -> (SFSpeechRecognizer, Locale)? {
    let supported = Array(SFSpeechRecognizer.supportedLocales())
    let matches = supported.filter { sameLanguage($0, requested) }
    guard !matches.isEmpty else {
        return nil
    }
    if let direct = SFSpeechRecognizer(locale: requested), sameLanguage(direct.locale, requested) {
        return (direct, direct.locale)
    }
    let requestedRegion = (requested.regionCode ?? "").lowercased()
    let sorted = matches.sorted { left, right in
        let leftRegion = (left.regionCode ?? "").lowercased()
        let rightRegion = (right.regionCode ?? "").lowercased()
        let leftExact = !requestedRegion.isEmpty && leftRegion == requestedRegion
        let rightExact = !requestedRegion.isEmpty && rightRegion == requestedRegion
        if leftExact != rightExact {
            return leftExact
        }
        return bcp47Identifier(for: left) < bcp47Identifier(for: right)
    }
    for candidate in sorted {
        if let recognizer = SFSpeechRecognizer(locale: candidate),
           sameLanguage(recognizer.locale, requested) {
            return (recognizer, recognizer.locale)
        }
    }
    return nil
}

func fallbackSupportedLanguages() -> [[String: Any]] {
    var entries: [[String: Any]] = []
    var seen = Set<String>()
    let supported = Array(SFSpeechRecognizer.supportedLocales())
    for candidate in supported.sorted(by: { bcp47Identifier(for: $0) < bcp47Identifier(for: $1) }) {
        guard let recognizer = SFSpeechRecognizer(locale: candidate),
              sameLanguage(recognizer.locale, candidate),
              recognizer.supportsOnDeviceRecognition else {
            continue
        }
        let id = bcp47Identifier(for: recognizer.locale)
        if seen.contains(id) {
            continue
        }
        seen.insert(id)
        entries.append([
            "id": id,
            "label": localeLabel(for: recognizer.locale),
            "onDevice": true,
            "assetStatus": "installed",
        ])
    }
    return entries
}

func resolveFallback(requested: Locale) -> FallbackResolution {
    guard let (recognizer, locale) = chooseFallbackRecognizer(requested: requested) else {
        return FallbackResolution(
            recognizer: nil,
            locale: nil,
            available: false,
            onDevice: false,
            supportedLanguages: []
        )
    }
    let onDevice = recognizer.supportsOnDeviceRecognition
    let available = recognizer.isAvailable && onDevice
    return FallbackResolution(
        recognizer: available ? recognizer : nil,
        locale: locale,
        available: available,
        onDevice: onDevice,
        supportedLanguages: fallbackSupportedLanguages()
    )
}

@available(macOS 26.0, *)
func modernAssetStatusString(_ status: AssetInventory.Status) -> String {
    switch status {
    case .installed:
        return "installed"
    case .supported:
        return "supported"
    case .downloading:
        return "downloading"
    case .unsupported:
        return "unsupported"
    @unknown default:
        return "unsupported"
    }
}

@available(macOS 26.0, *)
func modernSupportedLanguages() async -> [[String: Any]] {
    let supported = await SpeechTranscriber.supportedLocales
    var entries: [[String: Any]] = []
    var seen = Set<String>()
    for locale in supported.sorted(by: { bcp47Identifier(for: $0) < bcp47Identifier(for: $1) }) {
        let id = bcp47Identifier(for: locale)
        if seen.contains(id) {
            continue
        }
        seen.insert(id)
        let transcriber = SpeechTranscriber(
            locale: locale,
            transcriptionOptions: [],
            reportingOptions: [.volatileResults],
            attributeOptions: []
        )
        let status = await AssetInventory.status(forModules: [transcriber])
        let assetStatus = modernAssetStatusString(status)
        if assetStatus == "unsupported" {
            continue
        }
        entries.append([
            "id": id,
            "label": localeLabel(for: locale),
            "onDevice": true,
            "assetStatus": assetStatus,
        ])
    }
    return entries
}

func capabilitiesPayload(
    requestedRaw: String,
    locale: Locale?,
    api: String,
    engineAvailable: Bool,
    localeSupported: Bool,
    localeInstalled: Bool,
    assetStatus: String,
    reason: String?,
    maxReservedLocales: Int,
    supportedLanguages: [[String: Any]]
) -> [String: Any] {
    let microphone = microphoneAuthorizationStatus()
    let speech = speechRecognitionAuthorizationStatus()
    return [
        "type": "capabilities",
        "protocolVersion": helperProtocolVersion,
        "requestedLocale": requestedRaw,
        "locale": locale.map { bcp47Identifier(for: $0) } ?? NSNull(),
        "engine": "apple-speech",
        "api": api,
        "engineAvailable": engineAvailable,
        "localeSupported": localeSupported,
        "localeInstalled": localeInstalled,
        "assetStatus": assetStatus,
        "microphoneStatus": microphone,
        "speechRecognitionStatus": speech,
        "maxReservedLocales": maxReservedLocales,
        "reason": reason ?? NSNull(),
        "supportedLanguages": supportedLanguages,
    ]
}

func checkCapabilities(requestedRaw: String) async -> [String: Any] {
    let requested = requestedLocale(for: requestedRaw)
    if #available(macOS 26.0, *) {
        if SpeechTranscriber.isAvailable,
           let resolved = await SpeechTranscriber.supportedLocale(equivalentTo: requested) {
            let transcriber = SpeechTranscriber(
                locale: resolved,
                transcriptionOptions: [],
                reportingOptions: [.volatileResults],
                attributeOptions: []
            )
            let status = await AssetInventory.status(forModules: [transcriber])
            let assetStatus = modernAssetStatusString(status)
            let installed = status == .installed
            let reason: String?
            switch status {
            case .installed:
                reason = nil
            case .supported:
                reason = "assets-missing"
            case .downloading:
                reason = "assets-downloading"
            case .unsupported:
                reason = "locale-unsupported"
            @unknown default:
                reason = "locale-unsupported"
            }
            let languages = await modernSupportedLanguages()
            return capabilitiesPayload(
                requestedRaw: requestedRaw,
                locale: resolved,
                api: "speech-analyzer",
                engineAvailable: installed,
                localeSupported: status != .unsupported,
                localeInstalled: installed,
                assetStatus: assetStatus,
                reason: reason,
                maxReservedLocales: AssetInventory.maximumReservedLocales,
                supportedLanguages: languages
            )
        }
    }
    let fallback = resolveFallback(requested: requested)
    return capabilitiesPayload(
        requestedRaw: requestedRaw,
        locale: fallback.locale,
        api: "sf-speech",
        engineAvailable: fallback.available,
        localeSupported: fallback.available,
        localeInstalled: fallback.available,
        assetStatus: fallback.available ? "installed" : "n/a",
        reason: fallback.available ? nil : "locale-unsupported",
        maxReservedLocales: 0,
        supportedLanguages: fallback.supportedLanguages
    )
}

func parseLocaleArgument(_ args: [String]) -> String {
    var index = 0
    while index < args.count {
        let arg = args[index]
        if arg == "--locale", index + 1 < args.count {
            let value = args[index + 1]
            if !value.isEmpty {
                return value
            }
            index += 2
            continue
        }
        if arg.hasPrefix("--locale=") {
            let value = String(arg.dropFirst("--locale=".count))
            if !value.isEmpty {
                return value
            }
        }
        index += 1
    }
    return "auto"
}

func runDictationCheck(_ args: [String]) -> Never {
    let requestedRaw = parseLocaleArgument(args)
    Task {
        let payload = await checkCapabilities(requestedRaw: requestedRaw)
        emitJSON(payload)
        exit(0)
    }
    dispatchMain()
}

func runDictationRequestSpeech() -> Never {
    SFSpeechRecognizer.requestAuthorization { status in
        let result = mapAuthorizationResult(status)
        emitJSON([
            "type": "result",
            "protocolVersion": helperProtocolVersion,
            "status": result,
        ])
        exit(0)
    }
    dispatchMain()
}

// MARK: - Inject mode

var injectionTerminateRequested: sig_atomic_t = 0

func requestInjectionTerminate(_: Int32) {
    injectionTerminateRequested = 1
}

func restorePasteboardChecked(
    _ pasteboard: NSPasteboard,
    items: [SavedPasteboardItem]
) -> Bool {
    _ = pasteboard.clearContents()
    if items.isEmpty {
        return true
    }
    let restoredItems: [NSPasteboardItem] = items.map { saved in
        let item = NSPasteboardItem()
        for (type, data) in saved.entries {
            item.setData(data, forType: type)
        }
        return item
    }
    return pasteboard.writeObjects(restoredItems)
}

func emitInjectionResult(status: String, reason: String? = nil) -> Never {
    var payload: [String: Any] = [
        "type": "result",
        "protocolVersion": helperProtocolVersion,
        "status": status,
    ]
    if status == "failed" {
        payload["reason"] = reason ?? "bad-request"
    }
    emitJSON(payload)
    exit(0)
}

func runInjection(text: String) -> Never {
    let accessibility = AXIsProcessTrusted()
    let postEvent = CGPreflightPostEventAccess()
    if !accessibility || !postEvent {
        emitInjectionResult(status: "failed", reason: "permission-denied")
    }

    let pasteboard = NSPasteboard.general
    let savedItems = snapshotPasteboard(pasteboard)

    guard let source = CGEventSource(stateID: .privateState),
          let keyDown = CGEvent(keyboardEventSource: source, virtualKey: pasteKeyCode, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: source, virtualKey: pasteKeyCode, keyDown: false) else {
        emitInjectionResult(status: "failed", reason: "pasteboard-error")
    }

    injectionTerminateRequested = 0
    signal(SIGTERM, requestInjectionTerminate)
    signal(SIGINT, requestInjectionTerminate)
    if injectionTerminateRequested != 0 {
        exit(0)
    }

    _ = pasteboard.clearContents()
    let wrote = pasteboard.setString(text, forType: .string)
    let expectedChangeCount = pasteboard.changeCount
    if !wrote {
        if pasteboard.changeCount == expectedChangeCount {
            _ = restorePasteboardChecked(pasteboard, items: savedItems)
        }
        emitInjectionResult(status: "failed", reason: "pasteboard-error")
    }

    keyDown.flags = .maskCommand
    keyUp.flags = .maskCommand
    keyDown.post(tap: .cghidEventTap)
    keyUp.post(tap: .cghidEventTap)

    var remaining = injectionSettleMicroseconds
    while remaining > 0 {
        let slice: useconds_t = min(remaining, 10_000)
        usleep(slice)
        remaining -= slice
    }

    var restoreSucceeded = true
    if pasteboard.changeCount == expectedChangeCount {
        restoreSucceeded = restorePasteboardChecked(pasteboard, items: savedItems)
    }
    if injectionTerminateRequested != 0 {
        exit(0)
    }
    if !restoreSucceeded {
        emitInjectionResult(status: "failed", reason: "pasteboard-error")
    }
    emitInjectionResult(status: "injected")
}

func runInject() -> Never {
    var handled = false
    startStdinLineReader(onLine: { line in
        if handled {
            return
        }
        handled = true
        guard let command = decodeProtocolCommand(line),
              command.type == "inject",
              command.protocolVersion == helperProtocolVersion,
              let text = command.text,
              !text.isEmpty else {
            emitInjectionResult(status: "failed", reason: "bad-request")
        }
        runInjection(text: text)
    }, onEOF: {
        if !handled {
            emitInjectionResult(status: "failed", reason: "bad-request")
        }
    }, onOversized: {
        if !handled {
            handled = true
            emitInjectionResult(status: "failed", reason: "bad-request")
        }
    })
    dispatchMain()
}

// MARK: - Dictation audio capture and engines

struct AudioCaptureFailure: Error {}

final class AudioInputCapture: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private var tapInstalled = false
    private var running = false

    func start(onBuffer: @escaping (AVAudioPCMBuffer) -> Void) throws {
        let inputNode = engine.inputNode
        let format = inputNode.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw AudioCaptureFailure()
        }
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            onBuffer(buffer)
        }
        tapInstalled = true
        engine.prepare()
        do {
            try engine.start()
            running = true
        } catch {
            stop()
            throw error
        }
    }

    func stop() {
        if tapInstalled {
            engine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        if running {
            engine.stop()
            running = false
        }
    }
}

func formatsMatch(_ a: AVAudioFormat, _ b: AVAudioFormat) -> Bool {
    return a.sampleRate == b.sampleRate
        && a.channelCount == b.channelCount
        && a.commonFormat == b.commonFormat
}

final class AudioBufferConverter {
    private let inputFormat: AVAudioFormat
    private let outputFormat: AVAudioFormat
    private let converter: AVAudioConverter?

    init(inputFormat: AVAudioFormat, outputFormat: AVAudioFormat) {
        self.inputFormat = inputFormat
        self.outputFormat = outputFormat
        if formatsMatch(inputFormat, outputFormat) {
            self.converter = nil
        } else {
            self.converter = AVAudioConverter(from: inputFormat, to: outputFormat)
        }
    }

    func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let converter else {
            return buffer
        }
        let ratio = outputFormat.sampleRate / inputFormat.sampleRate
        let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up)) + 32
        guard capacity > 0,
              let output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else {
            return nil
        }
        var provided = false
        var conversionError: NSError?
        let status = converter.convert(to: output, error: &conversionError) { _, outStatus in
            if provided {
                outStatus.pointee = .noDataNow
                return nil
            }
            provided = true
            outStatus.pointee = .haveData
            return buffer
        }
        if status == .error || output.frameLength == 0 {
            return nil
        }
        return output
    }
}

@available(macOS 26.0, *)
final class ModernRecognitionRuntime: @unchecked Sendable {
    let locale: Locale
    let transcriber: SpeechTranscriber
    let analyzer: SpeechAnalyzer
    let analyzerFormat: AVAudioFormat
    let stream: AsyncStream<AnalyzerInput>
    let continuation: AsyncStream<AnalyzerInput>.Continuation
    private var converter: AudioBufferConverter?
    private let lock = NSLock()
    private var finalSegments: [String] = []
    private var volatileText = ""
    private var streamError: Error?
    private var analyzeTask: Task<Void, Never>?
    private var resultTask: Task<Void, Never>?
    var onPartial: ((String) -> Void)?
    var onError: ((Error) -> Void)?

    static func prepare(locale: Locale) async throws -> ModernRecognitionRuntime {
        let transcriber = SpeechTranscriber(
            locale: locale,
            transcriptionOptions: [],
            reportingOptions: [.volatileResults],
            attributeOptions: []
        )
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
            throw AudioCaptureFailure()
        }
        try await analyzer.prepareToAnalyze(in: format)
        let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
        return ModernRecognitionRuntime(
            locale: locale,
            transcriber: transcriber,
            analyzer: analyzer,
            analyzerFormat: format,
            stream: stream,
            continuation: continuation
        )
    }

    private init(
        locale: Locale,
        transcriber: SpeechTranscriber,
        analyzer: SpeechAnalyzer,
        analyzerFormat: AVAudioFormat,
        stream: AsyncStream<AnalyzerInput>,
        continuation: AsyncStream<AnalyzerInput>.Continuation
    ) {
        self.locale = locale
        self.transcriber = transcriber
        self.analyzer = analyzer
        self.analyzerFormat = analyzerFormat
        self.stream = stream
        self.continuation = continuation
    }

    func start() {
        resultTask = Task { [weak self] in
            guard let self else { return }
            do {
                for try await result in self.transcriber.results {
                    let text = String(result.text.characters)
                    let isFinal = result.isFinal
                    let cumulative = self.record(text: text, isFinal: isFinal)
                    if !isFinal && !cumulative.isEmpty {
                        DispatchQueue.main.async { [weak self] in
                            self?.onPartial?(cumulative)
                        }
                    }
                }
            } catch {
                self.recordError(error)
                DispatchQueue.main.async { [weak self] in
                    self?.onError?(error)
                }
            }
        }
        analyzeTask = Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await self.analyzer.analyzeSequence(self.stream)
            } catch {
                self.recordError(error)
                DispatchQueue.main.async { [weak self] in
                    self?.onError?(error)
                }
            }
        }
    }

    private func record(text: String, isFinal: Bool) -> String {
        lock.lock()
        defer { lock.unlock() }
        if isFinal {
            if !text.isEmpty {
                finalSegments.append(text)
            }
            volatileText = ""
        } else {
            volatileText = text
        }
        return finalSegments.joined() + volatileText
    }

    private func recordError(_ error: Error) {
        lock.lock()
        if streamError == nil {
            streamError = error
        }
        lock.unlock()
    }

    func append(buffer: AVAudioPCMBuffer, inputFormat: AVAudioFormat) {
        if converter == nil {
            converter = AudioBufferConverter(inputFormat: inputFormat, outputFormat: analyzerFormat)
        }
        guard let converted = converter?.convert(buffer) else {
            return
        }
        continuation.yield(AnalyzerInput(buffer: converted))
    }

    func stop() async throws -> String {
        continuation.finish()
        do {
            try await analyzer.finalizeAndFinishThroughEndOfInput()
        } catch {
            recordError(error)
        }
        await analyzeTask?.value
        await resultTask?.value
        let snapshot = currentSnapshot()
        if let capturedError = snapshot.error {
            throw capturedError
        }
        return snapshot.text
    }

    private func currentSnapshot() -> (error: Error?, text: String) {
        lock.lock()
        defer { lock.unlock() }
        return (streamError, finalSegments.joined())
    }

    func cancelTasks() {
        continuation.finish()
        analyzeTask?.cancel()
        resultTask?.cancel()
        let analyzer = self.analyzer
        Task {
            await analyzer.cancelAndFinishNow()
        }
    }
}

final class FallbackRecognitionRuntime: @unchecked Sendable {
    let recognizer: SFSpeechRecognizer
    let locale: Locale
    let request: SFSpeechAudioBufferRecognitionRequest
    private var converter: AudioBufferConverter?
    var task: SFSpeechRecognitionTask?
    var onPartial: ((String) -> Void)?
    var onFinal: ((String) -> Void)?
    var onError: ((Error) -> Void)?

    init(recognizer: SFSpeechRecognizer, locale: Locale) {
        self.recognizer = recognizer
        self.locale = locale
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        self.request = request
    }

    func start() {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.name = "dev.tranquility.dictation.recognition"
        recognizer.queue = queue
        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self else { return }
            DispatchQueue.main.async {
                if let error {
                    self.onError?(error)
                    return
                }
                guard let result else {
                    return
                }
                let text = result.bestTranscription.formattedString
                if result.isFinal {
                    self.onFinal?(text)
                } else {
                    self.onPartial?(text)
                }
            }
        }
    }

    func append(buffer: AVAudioPCMBuffer, inputFormat: AVAudioFormat) {
        let native = request.nativeAudioFormat
        if !formatsMatch(inputFormat, native) {
            if converter == nil {
                converter = AudioBufferConverter(inputFormat: inputFormat, outputFormat: native)
            }
            if let converted = converter?.convert(buffer) {
                request.append(converted)
            }
            return
        }
        request.append(buffer)
    }

    func finishAudio() {
        request.endAudio()
    }

    func cancel() {
        task?.cancel()
        task = nil
    }
}

enum SessionEngineResolution {
    case modern(Locale)
    case fallback(SFSpeechRecognizer, Locale)
    case unavailable(String)
}

func resolveSessionEngine(requestedRaw: String) async -> SessionEngineResolution {
    let requested = requestedLocale(for: requestedRaw)
    if #available(macOS 26.0, *) {
        if SpeechTranscriber.isAvailable,
           let resolved = await SpeechTranscriber.supportedLocale(equivalentTo: requested) {
            let transcriber = SpeechTranscriber(
                locale: resolved,
                transcriptionOptions: [],
                reportingOptions: [.volatileResults],
                attributeOptions: []
            )
            let status = await AssetInventory.status(forModules: [transcriber])
            switch status {
            case .installed:
                return .modern(resolved)
            case .supported:
                return .unavailable("assets-missing")
            case .downloading:
                return .unavailable("assets-downloading")
            case .unsupported:
                return .unavailable("locale-unsupported")
            @unknown default:
                return .unavailable("assets-missing")
            }
        }
    }
    let fallback = resolveFallback(requested: requested)
    if let recognizer = fallback.recognizer, let locale = fallback.locale, fallback.available {
        return .fallback(recognizer, locale)
    }
    return .unavailable("locale-unsupported")
}

func speechFrameworkErrorCode(_ error: NSError) -> String? {
    if #available(macOS 14.0, *), error.domain == SFSpeechErrorDomain {
        switch error.code {
        case 1:
            return "recognition-failed"
        case 2:
            return "audio-engine-failed"
        case 12:
            return "timeout"
        default:
            return "recognition-failed"
        }
    }
    return nil
}

func mapRecognitionError(_ error: Error) -> String {
    if error is CancellationError {
        return "canceled"
    }
    let nsError = error as NSError
    if let speechCode = speechFrameworkErrorCode(nsError) {
        return speechCode
    }
    switch (nsError.domain, nsError.code) {
    case ("kLSRErrorDomain", 301):
        return "canceled"
    case ("kLSRErrorDomain", 102):
        return "assets-missing"
    case ("kAFAssistantErrorDomain", 1110):
        return "no-speech"
    case ("kAFAssistantErrorDomain", 1700):
        return "speech-permission-denied"
    case ("kAFAssistantErrorDomain", 1101):
        return "no-speech"
    case ("kAFAssistantErrorDomain", 203):
        return "recognition-failed"
    default:
        return "recognition-failed"
    }
}

final class DictationSessionController: @unchecked Sendable {
    private enum Phase {
        case idle
        case starting
        case recording
        case stopping
    }

    private var phase: Phase = .idle
    private var sessionId: String?
    private var requestedLocaleRaw = "auto"
    private var pendingStop = false
    private var terminalEmitted = false
    private var capture: AudioInputCapture?
    private var modernRuntime: Any?
    private var fallbackRuntime: FallbackRecognitionRuntime?

    private func emitSessionEvent(
        type: String,
        fields: [String: Any] = [:],
        sessionId overrideSessionId: String? = nil
    ) {
        guard let sid = overrideSessionId ?? sessionId else {
            return
        }
        var payload = fields
        payload["type"] = type
        payload["protocolVersion"] = helperProtocolVersion
        payload["sessionId"] = sid
        emitJSON(payload)
    }

    private func emitReady(api: String, locale: Locale) {
        guard !terminalEmitted else { return }
        emitSessionEvent(type: "ready", fields: [
            "engine": "apple-speech",
            "api": api,
            "locale": bcp47Identifier(for: locale),
        ])
    }

    private func emitPartial(_ text: String) {
        guard !terminalEmitted, phase == .recording || phase == .stopping else { return }
        emitSessionEvent(type: "partial", fields: ["text": text])
    }

    private func stopAudioCapture() {
        capture?.stop()
        capture = nil
    }

    private func finishFinal(text: String) {
        guard !terminalEmitted else { return }
        terminalEmitted = true
        stopAudioCapture()
        fallbackRuntime?.task = nil
        fallbackRuntime = nil
        modernRuntime = nil
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var fields: [String: Any] = ["text": trimmed]
        if trimmed.isEmpty {
            fields["emptyReason"] = "no-speech"
        }
        emitSessionEvent(type: "final", fields: fields)
        exit(0)
    }

    private func failAndExit(code: String) {
        guard !terminalEmitted else { return }
        terminalEmitted = true
        stopAudioCapture()
        if let fallback = fallbackRuntime {
            fallback.cancel()
            fallbackRuntime = nil
        }
        if #available(macOS 26.0, *), let modern = modernRuntime as? ModernRecognitionRuntime {
            modern.cancelTasks()
            modernRuntime = nil
        }
        emitSessionEvent(type: "error", fields: ["code": code])
        exit(0)
    }

    private func cancelAndExit(emitCanceled: Bool) {
        stopAudioCapture()
        if let fallback = fallbackRuntime {
            fallback.cancel()
            fallbackRuntime = nil
        }
        if #available(macOS 26.0, *), let modern = modernRuntime as? ModernRecognitionRuntime {
            modern.cancelTasks()
            modernRuntime = nil
        }
        if emitCanceled && !terminalEmitted && sessionId != nil {
            terminalEmitted = true
            emitSessionEvent(type: "error", fields: ["code": "canceled"])
        }
        exit(0)
    }

    private func handleRecognitionError(_ error: Error) {
        let code = mapRecognitionError(error)
        if code == "no-speech" {
            finishFinal(text: "")
            return
        }
        failAndExit(code: code)
    }

    private func beginStop() {
        guard !terminalEmitted else { return }
        if phase == .starting {
            pendingStop = true
            return
        }
        guard phase == .recording else {
            return
        }
        phase = .stopping
        stopAudioCapture()
        if let fallback = fallbackRuntime {
            if fallback.task == nil {
                finishFinal(text: "")
                return
            }
            fallback.finishAudio()
            return
        }
        if #available(macOS 26.0, *), let modern = modernRuntime as? ModernRecognitionRuntime {
            Task {
                do {
                    let text = try await modern.stop()
                    DispatchQueue.main.async {
                        self.finishFinal(text: text)
                    }
                } catch {
                    DispatchQueue.main.async {
                        self.handleRecognitionError(error)
                    }
                }
            }
            return
        }
        finishFinal(text: "")
    }

    private func startFallback(recognizer: SFSpeechRecognizer, locale: Locale) {
        let runtime = FallbackRecognitionRuntime(recognizer: recognizer, locale: locale)
        fallbackRuntime = runtime
        runtime.onPartial = { [weak self] text in
            self?.emitPartial(text)
        }
        runtime.onFinal = { [weak self] text in
            self?.finishFinal(text: text)
        }
        runtime.onError = { [weak self] error in
            self?.handleRecognitionError(error)
        }
        runtime.start()
        let capture = AudioInputCapture()
        self.capture = capture
        do {
            try capture.start { [weak runtime] buffer in
                runtime?.append(buffer: buffer, inputFormat: buffer.format)
            }
        } catch {
            failAndExit(code: "audio-engine-failed")
            return
        }
        phase = .recording
        emitReady(api: "sf-speech", locale: locale)
        if pendingStop {
            pendingStop = false
            beginStop()
        }
    }

    @available(macOS 26.0, *)
    private func startModern(locale: Locale) {
        Task {
            do {
                let runtime = try await ModernRecognitionRuntime.prepare(locale: locale)
                DispatchQueue.main.async {
                    guard self.phase == .starting, !self.terminalEmitted else {
                        runtime.cancelTasks()
                        return
                    }
                    self.modernRuntime = runtime
                    runtime.onPartial = { [self] text in
                        self.emitPartial(text)
                    }
                    runtime.onError = { [self] error in
                        self.handleRecognitionError(error)
                    }
                    runtime.start()
                    let capture = AudioInputCapture()
                    self.capture = capture
                    do {
                        try capture.start { buffer in
                            runtime.append(buffer: buffer, inputFormat: buffer.format)
                        }
                    } catch {
                        self.failAndExit(code: "audio-engine-failed")
                        return
                    }
                    self.phase = .recording
                    self.emitReady(api: "speech-analyzer", locale: locale)
                    if self.pendingStop {
                        self.pendingStop = false
                        self.beginStop()
                    }
                }
            } catch {
                DispatchQueue.main.async {
                    guard self.phase == .starting, !self.terminalEmitted else { return }
                    self.failAndExit(code: mapRecognitionError(error))
                }
            }
        }
    }

    private func continueStart(_ resolution: SessionEngineResolution) {
        guard phase == .starting, !terminalEmitted else { return }
        switch resolution {
        case .unavailable(let code):
            failAndExit(code: code)
        case .fallback(let recognizer, let locale):
            let microphone = microphoneAuthorizationStatus()
            if microphone != "granted" {
                failAndExit(
                    code: microphone == "prompt"
                        ? "microphone-permission-needed"
                        : "microphone-permission-denied"
                )
                return
            }
            let speech = speechRecognitionAuthorizationStatus()
            if speech != "granted" {
                failAndExit(
                    code: speech == "prompt"
                        ? "speech-permission-needed"
                        : "speech-permission-denied"
                )
                return
            }
            startFallback(recognizer: recognizer, locale: locale)
        case .modern(let locale):
            let microphone = microphoneAuthorizationStatus()
            if microphone != "granted" {
                failAndExit(
                    code: microphone == "prompt"
                        ? "microphone-permission-needed"
                        : "microphone-permission-denied"
                )
                return
            }
            if #available(macOS 26.0, *) {
                startModern(locale: locale)
            } else {
                failAndExit(code: "locale-unsupported")
            }
        }
    }

    private func protocolBadRequest() {
        if terminalEmitted {
            exit(0)
        }
        if sessionId == nil {
            terminalEmitted = true
            emitJSON([
                "type": "error",
                "protocolVersion": helperProtocolVersion,
                "sessionId": "unknown",
                "code": "bad-request",
            ])
            exit(0)
        }
        failAndExit(code: "bad-request")
    }

    private func handleStart(_ command: ProtocolCommand) {
        guard command.protocolVersion == helperProtocolVersion,
              let sid = command.sessionId,
              !sid.isEmpty,
              let locale = command.locale,
              !locale.isEmpty else {
            protocolBadRequest()
            return
        }
        if phase != .idle || sessionId != nil {
            failAndExit(code: "bad-request")
            return
        }
        sessionId = sid
        requestedLocaleRaw = locale
        phase = .starting
        Task { [weak self] in
            let resolution = await resolveSessionEngine(requestedRaw: locale)
            DispatchQueue.main.async {
                self?.continueStart(resolution)
            }
        }
    }

    private func handleStop(_ command: ProtocolCommand) {
        guard command.protocolVersion == helperProtocolVersion,
              let sid = command.sessionId,
              sid == sessionId else {
            protocolBadRequest()
            return
        }
        switch phase {
        case .starting:
            pendingStop = true
        case .recording:
            beginStop()
        case .stopping, .idle:
            return
        }
    }

    private func handleCancel(_ command: ProtocolCommand) {
        guard command.protocolVersion == helperProtocolVersion,
              let sid = command.sessionId,
              sid == sessionId else {
            protocolBadRequest()
            return
        }
        cancelAndExit(emitCanceled: true)
    }

    func handleCommandLine(_ line: String) {
        guard let command = decodeProtocolCommand(line) else {
            protocolBadRequest()
            return
        }
        switch command.type {
        case "start":
            handleStart(command)
        case "stop":
            handleStop(command)
        case "cancel":
            handleCancel(command)
        default:
            protocolBadRequest()
        }
    }

    func handleOversizedLine() {
        if phase == .idle && sessionId == nil {
            protocolBadRequest()
            return
        }
        failAndExit(code: "bad-request")
    }

    func handleEOF() {
        cancelAndExit(emitCanceled: false)
    }

    func handleSignal() {
        cancelAndExit(emitCanceled: false)
    }
}

var dictationSignalSources: [DispatchSourceSignal] = []

func runDictation() -> Never {
    let controller = DictationSessionController()
    startStdinLineReader(
        onLine: { line in controller.handleCommandLine(line) },
        onEOF: { controller.handleEOF() },
        onOversized: { controller.handleOversizedLine() }
    )
    for sig in [SIGTERM, SIGINT] {
        signal(sig, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler {
            controller.handleSignal()
        }
        source.resume()
        dictationSignalSources.append(source)
    }
    dispatchMain()
}

// MARK: - Entry point

let arguments = Array(CommandLine.arguments.dropFirst())
guard let mode = arguments.first else {
    emitJSON(["status": "capture-failed", "message": "Missing helper mode."])
    exit(2)
}

switch mode {
case "hotkeys":
    runHotkeys(Array(arguments.dropFirst()))
case "capture":
    runCapture()
case "check":
    runCheck()
case "dictation-check":
    runDictationCheck(Array(arguments.dropFirst()))
case "dictation":
    runDictation()
case "dictation-request-speech":
    runDictationRequestSpeech()
case "inject":
    runInject()
default:
    emitJSON(["status": "capture-failed", "message": "Unknown helper mode: \(mode)"])
    exit(2)
}
