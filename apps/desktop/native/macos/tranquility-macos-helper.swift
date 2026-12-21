import AVFAudio
import AVFoundation
import AppKit
import ApplicationServices
import CoreGraphics
import Darwin
import Foundation
import MachO
import MediaPlayer
import Speech

let copyKeyCode: CGKeyCode = 0x08 // kVK_ANSI_C
let pasteKeyCode: CGKeyCode = 0x09 // kVK_ANSI_V
let fnKeyCode: CGKeyCode = 0x3F // kVK_Function
let kAXManualAccessibilityAttribute = "AXManualAccessibility"
let helperProtocolVersion = 1
let nowPlayingProtocolVersion = 1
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

final class ModernBridge {
    typealias ProbeFn = @convention(c) (UnsafePointer<CChar>?, Int32) -> UnsafeMutablePointer<CChar>?
    typealias FreeStringFn = @convention(c) (UnsafeMutablePointer<CChar>?) -> Void
    typealias EventCallback = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void
    typealias CreateFn = @convention(c) (UnsafePointer<CChar>?, EventCallback, UnsafeMutableRawPointer?) -> UnsafeMutableRawPointer?
    typealias HandleFn = @convention(c) (UnsafeMutableRawPointer?) -> Void
    typealias AppendFn = @convention(c) (UnsafeMutableRawPointer?, UnsafeMutableRawPointer?) -> Void
    typealias PrepareStartFn = @convention(c) (UnsafePointer<CChar>?, EventCallback, UnsafeMutableRawPointer?) -> UnsafeMutableRawPointer?
    typealias PrepareCancelFn = @convention(c) (UnsafeMutableRawPointer?) -> Void
    typealias PrepareDisposeFn = @convention(c) (UnsafeMutableRawPointer?) -> Void
    typealias PrepareReleaseFn = @convention(c) (UnsafeMutableRawPointer?) -> Void
    typealias LastErrorFn = @convention(c) () -> UnsafeMutablePointer<CChar>?

    static let shared: ModernBridge? = ModernBridge.load()

    private let handle: UnsafeMutableRawPointer
    private let probeFn: ProbeFn
    private let freeStringFn: FreeStringFn
    private let createFn: CreateFn
    private let appendFn: AppendFn
    private let stopFn: HandleFn
    private let cancelFn: HandleFn
    private let prepareStartFn: PrepareStartFn
    private let prepareCancelFn: PrepareCancelFn
    private let prepareDisposeFn: PrepareDisposeFn
    private let prepareReleaseFn: PrepareReleaseFn
    private let lastErrorFn: LastErrorFn

    private static func embeddedDylibData() -> Data? {
        guard let processHandle = dlopen(nil, RTLD_NOW),
              let symbol = dlsym(processHandle, "_mh_execute_header") else {
            return nil
        }
        let header = symbol.assumingMemoryBound(to: mach_header_64.self)
        var size: UInt = 0
        guard let section = getsectiondata(header, "__DATA", "__modern_dict", &size), size > 0 else {
            return nil
        }
        return Data(bytes: section, count: Int(size))
    }

    private static func writeEmbeddedDylib(_ data: Data) -> String? {
        let template = (NSTemporaryDirectory() as NSString).appendingPathComponent("tranquility-modern-XXXXXX")
        var path = Array(template.utf8CString)
        let fd = path.withUnsafeMutableBufferPointer { buffer in
            mkstemp(buffer.baseAddress)
        }
        guard fd >= 0 else {
            return nil
        }
        let pathString = String(cString: path)
        var writtenTotal = 0
        var writeSucceeded = false
        data.withUnsafeBytes { rawBuffer in
            guard let base = rawBuffer.baseAddress else {
                return
            }
            while writtenTotal < data.count {
                let result = write(fd, base.advanced(by: writtenTotal), data.count - writtenTotal)
                if result <= 0 {
                    break
                }
                writtenTotal += result
            }
            writeSucceeded = writtenTotal == data.count
        }
        close(fd)
        if !writeSucceeded {
            unlink(pathString)
            return nil
        }
        return pathString
    }

    private static func loadSymbol<T>(_ handle: UnsafeMutableRawPointer, _ name: String, as type: T.Type) -> T? {
        guard let symbol = dlsym(handle, name) else {
            return nil
        }
        return unsafeBitCast(symbol, to: T.self)
    }

    private static func load() -> ModernBridge? {
        guard let data = embeddedDylibData(), let path = writeEmbeddedDylib(data) else {
            return nil
        }
        defer { unlink(path) }
        guard let handle = dlopen(path, RTLD_NOW | RTLD_LOCAL) else {
            return nil
        }
        guard let probeFn = loadSymbol(handle, "tranquility_modern_probe", as: ProbeFn.self),
              let freeStringFn = loadSymbol(handle, "tranquility_modern_free_string", as: FreeStringFn.self),
              let createFn = loadSymbol(handle, "tranquility_modern_create", as: CreateFn.self),
              let appendFn = loadSymbol(handle, "tranquility_modern_append_audio", as: AppendFn.self),
              let stopFn = loadSymbol(handle, "tranquility_modern_stop", as: HandleFn.self),
              let cancelFn = loadSymbol(handle, "tranquility_modern_cancel", as: HandleFn.self),
              let prepareStartFn = loadSymbol(handle, "tranquility_modern_prepare_start", as: PrepareStartFn.self),
              let prepareCancelFn = loadSymbol(handle, "tranquility_modern_prepare_cancel", as: PrepareCancelFn.self),
              let prepareDisposeFn = loadSymbol(handle, "tranquility_modern_prepare_dispose", as: PrepareDisposeFn.self),
              let prepareReleaseFn = loadSymbol(handle, "tranquility_modern_prepare_release_reservation", as: PrepareReleaseFn.self),
              let lastErrorFn = loadSymbol(handle, "tranquility_modern_last_error", as: LastErrorFn.self) else {
            dlclose(handle)
            return nil
        }
        return ModernBridge(
            handle: handle,
            probeFn: probeFn,
            freeStringFn: freeStringFn,
            createFn: createFn,
            appendFn: appendFn,
            stopFn: stopFn,
            cancelFn: cancelFn,
            prepareStartFn: prepareStartFn,
            prepareCancelFn: prepareCancelFn,
            prepareDisposeFn: prepareDisposeFn,
            prepareReleaseFn: prepareReleaseFn,
            lastErrorFn: lastErrorFn
        )
    }

    private init(
        handle: UnsafeMutableRawPointer,
        probeFn: @escaping ProbeFn,
        freeStringFn: @escaping FreeStringFn,
        createFn: @escaping CreateFn,
        appendFn: @escaping AppendFn,
        stopFn: @escaping HandleFn,
        cancelFn: @escaping HandleFn,
        prepareStartFn: @escaping PrepareStartFn,
        prepareCancelFn: @escaping PrepareCancelFn,
        prepareDisposeFn: @escaping PrepareDisposeFn,
        prepareReleaseFn: @escaping PrepareReleaseFn,
        lastErrorFn: @escaping LastErrorFn
    ) {
        self.handle = handle
        self.probeFn = probeFn
        self.freeStringFn = freeStringFn
        self.createFn = createFn
        self.appendFn = appendFn
        self.stopFn = stopFn
        self.cancelFn = cancelFn
        self.prepareStartFn = prepareStartFn
        self.prepareCancelFn = prepareCancelFn
        self.prepareDisposeFn = prepareDisposeFn
        self.prepareReleaseFn = prepareReleaseFn
        self.lastErrorFn = lastErrorFn
    }

    func probe(requestedRaw: String, includeLanguages: Bool) -> [String: Any]? {
        let pointer = requestedRaw.withCString { probeFn($0, includeLanguages ? 1 : 0) }
        guard let pointer else {
            return nil
        }
        defer { freeStringFn(pointer) }
        let string = String(cString: pointer)
        guard let data = string.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any] else {
            return nil
        }
        return object
    }

    func start(
        localeId: String,
        callback: @escaping EventCallback,
        userData: UnsafeMutableRawPointer?
    ) -> UnsafeMutableRawPointer? {
        return localeId.withCString { createFn($0, callback, userData) }
    }

    func appendAudio(handle: UnsafeMutableRawPointer, buffer: AVAudioPCMBuffer) {
        appendFn(handle, Unmanaged.passUnretained(buffer).toOpaque())
    }

    func stop(handle: UnsafeMutableRawPointer) {
        stopFn(handle)
    }

    func cancel(handle: UnsafeMutableRawPointer) {
        cancelFn(handle)
    }

    func startPrepare(
        localeId: String,
        callback: @escaping EventCallback,
        userData: UnsafeMutableRawPointer?
    ) -> UnsafeMutableRawPointer? {
        return localeId.withCString { prepareStartFn($0, callback, userData) }
    }

    func cancelPrepare(handle: UnsafeMutableRawPointer) {
        prepareCancelFn(handle)
    }

    func disposePrepare(handle: UnsafeMutableRawPointer) {
        prepareDisposeFn(handle)
    }

    func releasePrepareReservation(handle: UnsafeMutableRawPointer) {
        prepareReleaseFn(handle)
    }

    func lastError() -> String {
        guard let pointer = lastErrorFn() else {
            return "recognition-failed"
        }
        defer { freeStringFn(pointer) }
        let code = String(cString: pointer)
        return code.isEmpty ? "recognition-failed" : code
    }
}

func checkCapabilities(requestedRaw: String) -> [String: Any] {
    let requested = requestedLocale(for: requestedRaw)
    if #available(macOS 26.0, *),
       let probe = ModernBridge.shared?.probe(requestedRaw: requestedRaw, includeLanguages: true),
       probe["modern"] as? Bool == true {
        let locale = (probe["locale"] as? String).map { Locale(identifier: $0) }
        return capabilitiesPayload(
            requestedRaw: requestedRaw,
            locale: locale,
            api: "speech-analyzer",
            engineAvailable: probe["engineAvailable"] as? Bool ?? false,
            localeSupported: probe["localeSupported"] as? Bool ?? false,
            localeInstalled: probe["localeInstalled"] as? Bool ?? false,
            assetStatus: probe["assetStatus"] as? String ?? "unsupported",
            reason: probe["reason"] as? String,
            maxReservedLocales: probe["maxReservedLocales"] as? Int ?? 0,
            supportedLanguages: probe["supportedLanguages"] as? [[String: Any]] ?? []
        )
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
    let payload = checkCapabilities(requestedRaw: requestedRaw)
    emitJSON(payload)
    exit(0)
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

func resolveSessionEngine(requestedRaw: String) -> SessionEngineResolution {
    let requested = requestedLocale(for: requestedRaw)
    if #available(macOS 26.0, *),
       let probe = ModernBridge.shared?.probe(requestedRaw: requestedRaw, includeLanguages: false),
       probe["modern"] as? Bool == true {
        guard let localeId = probe["locale"] as? String else {
            return .unavailable("locale-unsupported")
        }
        if probe["engineAvailable"] as? Bool == true {
            return .modern(Locale(identifier: localeId))
        }
        switch probe["reason"] as? String {
        case "assets-downloading":
            return .unavailable("assets-downloading")
        case "locale-unsupported":
            return .unavailable("locale-unsupported")
        default:
            return .unavailable("assets-missing")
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

private let modernSessionEventCallback: @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void = {
    userData, eventPointer in
    let jsonString = String(cString: eventPointer)
    guard let userData else { return }
    let controller = Unmanaged<DictationSessionController>.fromOpaque(userData).takeUnretainedValue()
    DispatchQueue.main.async {
        controller.handleModernEvent(jsonString)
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
    private var pendingStop = false
    private var terminalEmitted = false
    private var capture: AudioInputCapture?
    private var modernSessionHandle: UnsafeMutableRawPointer?
    private var fallbackRuntime: FallbackRecognitionRuntime?
    private var permissionTimer: DispatchSourceTimer?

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

    private func stopPermissionMonitor() {
        permissionTimer?.cancel()
        permissionTimer = nil
    }

    private func startPermissionMonitor(api: String) {
        stopPermissionMonitor()
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now() + .milliseconds(250), repeating: .milliseconds(250))
        timer.setEventHandler { [weak self] in
            guard let self,
                  !self.terminalEmitted,
                  self.phase == .recording || self.phase == .stopping else {
                return
            }
            let microphone = microphoneAuthorizationStatus()
            if microphone != "granted" {
                self.failAndExit(
                    code: microphone == "prompt"
                        ? "microphone-permission-needed"
                        : "microphone-permission-denied"
                )
                return
            }
            if api == "sf-speech" {
                let speech = speechRecognitionAuthorizationStatus()
                if speech != "granted" {
                    self.failAndExit(
                        code: speech == "prompt"
                            ? "speech-permission-needed"
                            : "speech-permission-denied"
                    )
                }
            }
        }
        timer.resume()
        permissionTimer = timer
    }

    private func finishFinal(text: String) {
        guard !terminalEmitted else { return }
        terminalEmitted = true
        stopPermissionMonitor()
        stopAudioCapture()
        fallbackRuntime?.task = nil
        fallbackRuntime = nil
        modernSessionHandle = nil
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
        stopPermissionMonitor()
        stopAudioCapture()
        if let fallback = fallbackRuntime {
            fallback.cancel()
            fallbackRuntime = nil
        }
        if let handle = modernSessionHandle {
            ModernBridge.shared?.cancel(handle: handle)
            modernSessionHandle = nil
        }
        emitSessionEvent(type: "error", fields: ["code": code])
        exit(0)
    }

    private func cancelAndExit(emitCanceled: Bool) {
        stopPermissionMonitor()
        stopAudioCapture()
        if let fallback = fallbackRuntime {
            fallback.cancel()
            fallbackRuntime = nil
        }
        if let handle = modernSessionHandle {
            ModernBridge.shared?.cancel(handle: handle)
            modernSessionHandle = nil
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
        if let handle = modernSessionHandle {
            ModernBridge.shared?.stop(handle: handle)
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
        startPermissionMonitor(api: "sf-speech")
        if pendingStop {
            pendingStop = false
            beginStop()
        }
    }

    func handleModernEvent(_ jsonString: String) {
        guard !terminalEmitted else { return }
        guard let data = jsonString.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any],
              let type = object["type"] as? String else {
            return
        }
        switch type {
        case "partial":
            if let text = object["text"] as? String {
                emitPartial(text)
            }
        case "final":
            finishFinal(text: object["text"] as? String ?? "")
        case "error":
            let code = object["code"] as? String ?? "recognition-failed"
            if code == "no-speech" {
                finishFinal(text: "")
            } else {
                failAndExit(code: code)
            }
        default:
            return
        }
    }

    private func startModern(locale: Locale) {
        guard let bridge = ModernBridge.shared else {
            failAndExit(code: "recognition-failed")
            return
        }
        guard let handle = bridge.start(
            localeId: bcp47Identifier(for: locale),
            callback: modernSessionEventCallback,
            userData: Unmanaged.passUnretained(self).toOpaque()
        ) else {
            failAndExit(code: bridge.lastError())
            return
        }
        modernSessionHandle = handle
        guard phase == .starting, !terminalEmitted else {
            bridge.cancel(handle: handle)
            modernSessionHandle = nil
            return
        }
        let capture = AudioInputCapture()
        self.capture = capture
        do {
            try capture.start { buffer in
                bridge.appendAudio(handle: handle, buffer: buffer)
            }
        } catch {
            bridge.cancel(handle: handle)
            modernSessionHandle = nil
            failAndExit(code: "audio-engine-failed")
            return
        }
        phase = .recording
        emitReady(api: "speech-analyzer", locale: locale)
        startPermissionMonitor(api: "speech-analyzer")
        if pendingStop {
            pendingStop = false
            beginStop()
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
        phase = .starting
        let resolution = resolveSessionEngine(requestedRaw: locale)
        continueStart(resolution)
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

// MARK: - Explicit language asset preparation mode

func parsePrepareLocaleArgument(_ args: [String]) -> String? {
    var value: String?
    var index = 0
    while index < args.count {
        let arg = args[index]
        if arg == "--locale" {
            guard index + 1 < args.count, value == nil else {
                return nil
            }
            value = args[index + 1]
            index += 2
            continue
        }
        if arg.hasPrefix("--locale=") {
            guard value == nil else {
                return nil
            }
            value = String(arg.dropFirst("--locale=".count))
            index += 1
            continue
        }
        return nil
    }
    guard let raw = value,
          !raw.isEmpty,
          raw.count <= 64,
          raw.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
          raw.rangeOfCharacter(from: .controlCharacters) == nil else {
        return nil
    }
    return raw
}

private let prepareEventCallback: @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void = {
    userData, eventPointer in
    let jsonString = String(cString: eventPointer)
    guard let userData else { return }
    let controller = Unmanaged<DictationPrepareController>.fromOpaque(userData).takeUnretainedValue()
    DispatchQueue.main.async {
        controller.handleModernEvent(jsonString)
    }
}

// Align with AppleDictationEngine's prepare force-kill grace: the fallback
// release below runs before the helper exits after this cancellation window.
let prepareCancellationGraceSeconds: TimeInterval = 5.0

final class DictationPrepareController {
    private let requestedLocale: String
    private var bridge: ModernBridge?
    private var handle: UnsafeMutableRawPointer?
    private var terminal = false
    private var cancelRequested = false

    init(requestedLocale: String) {
        self.requestedLocale = requestedLocale
    }

    private func stablePrepareCode(_ raw: String) -> String {
        switch raw {
        case "locale-unsupported", "assets-missing", "assets-downloading", "bad-request",
             "unsupported-os", "timeout", "canceled":
            return raw
        default:
            return "assets-missing"
        }
    }

    private func emitEvent(type: String, fields: [String: Any] = [:]) {
        var payload = fields
        payload["type"] = type
        payload["protocolVersion"] = helperProtocolVersion
        if payload["locale"] == nil {
            payload["locale"] = requestedLocale
        }
        emitJSON(payload)
    }

    private func cleanupHandle() {
        if let handle, let bridge {
            bridge.disposePrepare(handle: handle)
        }
        handle = nil
        bridge = nil
    }

    private func finishError(_ code: String, locale: String? = nil) -> Never {
        guard !terminal else { exit(0) }
        terminal = true
        var fields: [String: Any] = ["code": stablePrepareCode(code)]
        if let locale, !locale.isEmpty {
            fields["locale"] = locale
        }
        emitEvent(type: "error", fields: fields)
        cleanupHandle()
        exit(0)
    }

    @available(macOS 26.0, *)
    private func startModern(bridge: ModernBridge) -> Bool {
        guard let modernHandle = bridge.startPrepare(
            localeId: requestedLocale,
            callback: prepareEventCallback,
            userData: Unmanaged.passUnretained(self).toOpaque()
        ) else {
            let lastError = bridge.lastError()
            finishError(lastError == "unsupported-os" ? "unsupported-os" : "assets-missing")
        }
        self.bridge = bridge
        self.handle = modernHandle
        return true
    }

    func start() -> Bool {
        if #available(macOS 26.0, *) {
            if let bridge = ModernBridge.shared {
                return startModern(bridge: bridge)
            }
        }
        finishError("unsupported-os")
    }

    func cancel() {
        guard !terminal, !cancelRequested, let handle, let bridge else {
            return
        }
        cancelRequested = true
        bridge.cancelPrepare(handle: handle)
        DispatchQueue.main.asyncAfter(deadline: .now() + prepareCancellationGraceSeconds) { [weak self] in
            guard let self, !self.terminal else { return }
            if let currentHandle = self.handle, let currentBridge = self.bridge {
                currentBridge.releasePrepareReservation(handle: currentHandle)
            }
            self.finishError("canceled")
        }
    }

    func handleModernEvent(_ jsonString: String) {
        guard !terminal else { return }
        guard let data = jsonString.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: Any],
              let type = object["type"] as? String else {
            return
        }
        let locale = (object["locale"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        switch type {
        case "progress":
            let rawProgress = (object["progress"] as? NSNumber)?.intValue ?? 0
            let bounded = min(100, max(0, rawProgress))
            emitEvent(type: "progress", fields: [
                "locale": locale ?? requestedLocale,
                "progress": bounded,
            ])
        case "installed":
            terminal = true
            emitEvent(type: "installed", fields: ["locale": locale ?? requestedLocale])
            cleanupHandle()
            exit(0)
        case "error":
            let code = object["code"] as? String ?? "assets-missing"
            finishError(code, locale: locale)
        default:
            return
        }
    }
}

func runDictationPrepare(_ args: [String]) -> Never {
    guard let locale = parsePrepareLocaleArgument(args) else {
        emitJSON([
            "type": "error",
            "protocolVersion": helperProtocolVersion,
            "locale": "auto",
            "code": "bad-request",
        ])
        exit(0)
    }
    let controller = DictationPrepareController(requestedLocale: locale)
    var signalSources: [DispatchSourceSignal] = []
    for sig in [SIGTERM, SIGINT] {
        signal(sig, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler {
            controller.cancel()
        }
        source.resume()
        signalSources.append(source)
    }
    guard controller.start() else {
        exit(0)
    }
    withExtendedLifetime((controller, signalSources)) {
        dispatchMain()
    }
}

// MARK: - Read-Aloud Now Playing mode

struct NowPlayingProtocolCommand: Decodable {
    let type: String
    let protocolVersion: Int?
    let state: String?
    let title: String?
    let artist: String?
    let ownerBookId: String?
}

final class NowPlayingController {
    private let infoCenter = MPNowPlayingInfoCenter.default()
    private let commandCenter = MPRemoteCommandCenter.shared()
    private var commandTargets: [(MPRemoteCommand, Any)] = []
    private var active = false
    private var terminated = false

    init() {
        registerRemoteCommands()
        setRemoteCommandsEnabled(false)
    }

    private func emitEvent(_ payload: [String: Any]) {
        var event = payload
        event["protocolVersion"] = nowPlayingProtocolVersion
        emitJSON(event)
    }

    private func registerRemoteCommands() {
        let play = commandCenter.playCommand
        let pause = commandCenter.pauseCommand
        let toggle = commandCenter.togglePlayPauseCommand
        let next = commandCenter.nextTrackCommand
        let previous = commandCenter.previousTrackCommand
        let stop = commandCenter.stopCommand
        let playTarget = play.addTarget { [weak self] _ in
            self?.handleRemoteCommand("play") ?? .commandFailed
        }
        let pauseTarget = pause.addTarget { [weak self] _ in
            self?.handleRemoteCommand("pause") ?? .commandFailed
        }
        let toggleTarget = toggle.addTarget { [weak self] _ in
            self?.handleRemoteCommand("toggle") ?? .commandFailed
        }
        let nextTarget = next.addTarget { [weak self] _ in
            self?.handleRemoteCommand("next") ?? .commandFailed
        }
        let previousTarget = previous.addTarget { [weak self] _ in
            self?.handleRemoteCommand("previous") ?? .commandFailed
        }
        let stopTarget = stop.addTarget { [weak self] _ in
            self?.handleRemoteCommand("stop") ?? .commandFailed
        }
        commandTargets = [
            (play, playTarget),
            (pause, pauseTarget),
            (toggle, toggleTarget),
            (next, nextTarget),
            (previous, previousTarget),
            (stop, stopTarget),
        ]
    }

    private func setRemoteCommandsEnabled(_ enabled: Bool) {
        commandCenter.playCommand.isEnabled = enabled
        commandCenter.pauseCommand.isEnabled = enabled
        commandCenter.togglePlayPauseCommand.isEnabled = enabled
        commandCenter.nextTrackCommand.isEnabled = enabled
        commandCenter.previousTrackCommand.isEnabled = enabled
        commandCenter.stopCommand.isEnabled = enabled
    }

    private func handleRemoteCommand(_ command: String) -> MPRemoteCommandHandlerStatus {
        guard active, !terminated else {
            return .noActionableNowPlayingItem
        }
        emitEvent(["type": "remote-command", "command": command])
        return .success
    }

    func emitReady() {
        emitEvent([
            "type": "ready",
            "mode": "now-playing",
        ])
    }

    func emitBadRequest() {
        emitEvent([
            "type": "error",
            "code": "bad-request",
        ])
    }

    func update(state: String, title: String, artist: String, ownerBookId: String?) {
        guard !terminated, state == "playing" || state == "paused", !title.isEmpty, !artist.isEmpty else {
            emitBadRequest()
            return
        }
        let playing = state == "playing"
        var info = infoCenter.nowPlayingInfo ?? [:]
        info[MPMediaItemPropertyTitle] = title
        info[MPMediaItemPropertyArtist] = artist
        if let ownerBookId, !ownerBookId.isEmpty {
            info[MPMediaItemPropertyAlbumTitle] = ownerBookId
            info[MPNowPlayingInfoPropertyExternalContentIdentifier] = ownerBookId
        } else {
            info.removeValue(forKey: MPMediaItemPropertyAlbumTitle)
            info.removeValue(forKey: MPNowPlayingInfoPropertyExternalContentIdentifier)
        }
        info[MPNowPlayingInfoPropertyPlaybackRate] = NSNumber(value: playing ? 1.0 : 0.0)
        info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = NSNumber(value: 1.0)
        infoCenter.nowPlayingInfo = info
        infoCenter.playbackState = playing ? .playing : .paused
        active = true
        setRemoteCommandsEnabled(true)
    }

    func clear() {
        active = false
        infoCenter.nowPlayingInfo = nil
        infoCenter.playbackState = .stopped
        setRemoteCommandsEnabled(false)
    }

    func handleLine(_ line: String) {
        guard let data = line.data(using: .utf8),
              let command = try? JSONDecoder().decode(NowPlayingProtocolCommand.self, from: data) else {
            emitBadRequest()
            return
        }
        guard command.protocolVersion == nowPlayingProtocolVersion else {
            emitBadRequest()
            return
        }
        switch command.type {
        case "update":
            guard let state = command.state,
                  let title = command.title,
                  let artist = command.artist else {
                emitBadRequest()
                return
            }
            update(
                state: state,
                title: title,
                artist: artist,
                ownerBookId: command.ownerBookId
            )
        case "clear":
            clear()
        default:
            emitBadRequest()
        }
    }

    func handleOversizedLine() {
        emitBadRequest()
    }

    func shutdown() {
        guard !terminated else {
            return
        }
        terminated = true
        clear()
        for (command, target) in commandTargets {
            command.removeTarget(target)
        }
        commandTargets = []
    }

    func shutdownAndExit() -> Never {
        shutdown()
        exit(0)
    }
}

var nowPlayingSignalSources: [DispatchSourceSignal] = []

func runNowPlaying() -> Never {
    let controller = NowPlayingController()
    startStdinLineReader(
        onLine: { line in controller.handleLine(line) },
        onEOF: { controller.shutdownAndExit() },
        onOversized: { controller.handleOversizedLine() }
    )
    for sig in [SIGTERM, SIGINT] {
        signal(sig, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
        source.setEventHandler {
            controller.shutdownAndExit()
        }
        source.resume()
        nowPlayingSignalSources.append(source)
    }
    controller.emitReady()
    withExtendedLifetime((controller, nowPlayingSignalSources)) {
        dispatchMain()
    }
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
case "dictation-prepare":
    runDictationPrepare(Array(arguments.dropFirst()))
case "inject":
    runInject()
case "now-playing":
    runNowPlaying()
default:
    emitJSON(["status": "capture-failed", "message": "Unknown helper mode: \(mode)"])
    exit(2)
}
