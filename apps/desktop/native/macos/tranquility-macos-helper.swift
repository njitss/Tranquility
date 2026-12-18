import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

let copyKeyCode: CGKeyCode = 0x08 // kVK_ANSI_C
let fnKeyCode: CGKeyCode = 0x3F // kVK_Function
let kAXManualAccessibilityAttribute = "AXManualAccessibility"

func isFnDown(_ flags: CGEventFlags) -> Bool {
    if flags.contains(.maskSecondaryFn) {
        return true
    }
    // macOS 27 can deliver Fn flagsChanged events without the function modifier flag.
    return CGEventSource.keyState(.hidSystemState, key: fnKeyCode)
}

func emitJSON(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: []) else {
        return
    }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([0x0A]))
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
default:
    emitJSON(["status": "capture-failed", "message": "Unknown helper mode: \(mode)"])
    exit(2)
}
