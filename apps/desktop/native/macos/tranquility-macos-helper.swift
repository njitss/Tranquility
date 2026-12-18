import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

let copyKeyCode: CGKeyCode = 0x08 // kVK_ANSI_C
let kAXManualAccessibilityAttribute = "AXManualAccessibility"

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

final class HotkeyController {
    private let actions: [String]
    private var chordDown = false
    var tapPort: CFMachPort?

    init(actions: [String]) {
        self.actions = actions
    }

    func handle(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let tapPort {
                CGEvent.tapEnable(tap: tapPort, enable: true)
            }
            return
        }
        guard type == .flagsChanged else {
            return
        }
        let flags = event.flags
        let bothDown = flags.contains(.maskAlternate) && flags.contains(.maskSecondaryFn)
        if bothDown {
            if !chordDown {
                chordDown = true
                for action in actions {
                    emitJSON(["type": "hotkey", "action": action])
                }
            }
        } else {
            chordDown = false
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

func parseHotkeyActions(_ args: [String]) -> [String]? {
    var actions: [String] = []
    var index = 0
    while index < args.count {
        if args[index] == "--binding", index + 1 < args.count {
            let spec = args[index + 1]
            let parts = spec.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2, !parts[0].isEmpty else {
                return nil
            }
            let action = String(parts[0])
            let accelerator = String(parts[1])
            guard isSupportedOptionFnAccelerator(accelerator) else {
                return nil
            }
            if !actions.contains(action) {
                actions.append(action)
            }
            index += 2
        } else {
            index += 1
        }
    }
    return actions.isEmpty ? nil : actions
}

func runHotkeys(_ args: [String]) -> Never {
    guard let actions = parseHotkeyActions(args) else {
        emitHotkeyError("unsupported-fn")
    }
    guard CGPreflightListenEventAccess() else {
        emitHotkeyError("input-monitoring")
    }

    let controller = HotkeyController(actions: actions)
    let mask = CGEventMask(1) << CGEventType.flagsChanged.rawValue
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
        let held = flags.contains(.maskAlternate) || flags.contains(.maskSecondaryFn)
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
        if let text = copiedText, !text.isEmpty {
            emitJSON(["status": "ok", "text": text])
        } else {
            emitJSON(["status": "no-selection"])
        }
    } else {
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
