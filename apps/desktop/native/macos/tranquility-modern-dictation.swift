import AVFAudio
import AVFoundation
import Foundation
import Speech

// This module is embedded into the single macOS helper executable and only
// loaded on macOS 26+ where Swift's concurrency runtime and SpeechAnalyzer
// are available. The main helper and its fallback path stay free of Swift
// concurrency runtime dependencies so the binary runs on macOS 11.

typealias ModernEventCallback = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void

private func jsonCString(_ object: [String: Any]) -> UnsafeMutablePointer<CChar>? {
    guard JSONSerialization.isValidJSONObject(object),
          let data = try? JSONSerialization.data(withJSONObject: object, options: []),
          let string = String(data: data, encoding: .utf8) else {
        return nil
    }
    return strdup(string)
}

@_cdecl("tranquility_modern_free_string")
public func tranquilityModernFreeString(_ pointer: UnsafeMutablePointer<CChar>?) {
    if let pointer {
        free(pointer)
    }
}

private let modernLastErrorLock = NSLock()
private var modernLastError = "recognition-failed"

private func setModernLastError(_ code: String) {
    modernLastErrorLock.lock()
    modernLastError = code
    modernLastErrorLock.unlock()
}

private func getModernLastError() -> String {
    modernLastErrorLock.lock()
    defer { modernLastErrorLock.unlock() }
    return modernLastError
}

@_cdecl("tranquility_modern_last_error")
public func tranquilityModernLastError() -> UnsafeMutablePointer<CChar>? {
    return strdup(getModernLastError())
}

func modernBcp47Identifier(for locale: Locale) -> String {
    if #available(macOS 13.0, *) {
        return locale.identifier(.bcp47)
    }
    return locale.identifier.replacingOccurrences(of: "_", with: "-")
}

func modernRequestedLocale(for raw: String) -> Locale {
    if raw == "auto" || raw.isEmpty {
        return Locale.current
    }
    return Locale(identifier: raw)
}

func modernLocaleLabel(for locale: Locale) -> String {
    let id = modernBcp47Identifier(for: locale)
    let display = Locale.current.localizedString(forIdentifier: id)
    if let display, !display.isEmpty {
        return display
    }
    return id
}

func modernFormatsMatch(_ a: AVAudioFormat, _ b: AVAudioFormat) -> Bool {
    return a.sampleRate == b.sampleRate
        && a.channelCount == b.channelCount
        && a.commonFormat == b.commonFormat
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
    for locale in supported.sorted(by: { modernBcp47Identifier(for: $0) < modernBcp47Identifier(for: $1) }) {
        let id = modernBcp47Identifier(for: locale)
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
            "label": modernLocaleLabel(for: locale),
            "onDevice": true,
            "assetStatus": assetStatus,
        ])
    }
    return entries
}

@available(macOS 26.0, *)
func modernProbePayload(requestedRaw: String, includeLanguages: Bool) async -> [String: Any] {
    let requested = modernRequestedLocale(for: requestedRaw)
    guard SpeechTranscriber.isAvailable,
          let resolved = await SpeechTranscriber.supportedLocale(equivalentTo: requested) else {
        return ["modern": false]
    }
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
    let languages: [[String: Any]]
    if includeLanguages {
        languages = await modernSupportedLanguages()
    } else {
        languages = []
    }
    return [
        "modern": true,
        "locale": modernBcp47Identifier(for: resolved),
        "engineAvailable": installed,
        "localeSupported": status != .unsupported,
        "localeInstalled": installed,
        "assetStatus": assetStatus,
        "reason": reason ?? NSNull(),
        "maxReservedLocales": AssetInventory.maximumReservedLocales,
        "supportedLanguages": languages,
    ]
}

final class ProbeResultBox: @unchecked Sendable {
    private let lock = NSLock()
    private var payload: [String: Any]?

    func set(_ value: [String: Any]) {
        lock.lock()
        payload = value
        lock.unlock()
    }

    func get() -> [String: Any]? {
        lock.lock()
        defer { lock.unlock() }
        return payload
    }
}

@_cdecl("tranquility_modern_probe")
public func tranquilityModernProbe(
    _ requestedRawPtr: UnsafePointer<CChar>?,
    _ includeLanguages: Int32
) -> UnsafeMutablePointer<CChar>? {
    let requestedRaw = requestedRawPtr.map { String(cString: $0) } ?? "auto"
    if #available(macOS 26.0, *) {
        let box = ProbeResultBox()
        let semaphore = DispatchSemaphore(value: 0)
        Task {
            let payload = await modernProbePayload(
                requestedRaw: requestedRaw,
                includeLanguages: includeLanguages != 0
            )
            box.set(payload)
            semaphore.signal()
        }
        semaphore.wait()
        return jsonCString(box.get() ?? ["modern": false])
    }
    return jsonCString(["modern": false])
}

func modernMapRecognitionError(_ error: Error) -> String {
    if error is CancellationError {
        return "canceled"
    }
    let nsError = error as NSError
    if #available(macOS 14.0, *), nsError.domain == SFSpeechErrorDomain {
        switch nsError.code {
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

final class AudioBufferConverter {
    private let inputFormat: AVAudioFormat
    private let outputFormat: AVAudioFormat
    private let converter: AVAudioConverter?

    init(inputFormat: AVAudioFormat, outputFormat: AVAudioFormat) {
        self.inputFormat = inputFormat
        self.outputFormat = outputFormat
        if modernFormatsMatch(inputFormat, outputFormat) {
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
    private var stopRequested = false
    private var terminal = false
    private let callback: ModernEventCallback
    private let userData: UnsafeMutableRawPointer?

    static func prepare(
        locale: Locale,
        callback: @escaping @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void,
        userData: UnsafeMutableRawPointer?
    ) async throws -> ModernRecognitionRuntime {
        let transcriber = SpeechTranscriber(
            locale: locale,
            transcriptionOptions: [],
            reportingOptions: [.volatileResults],
            attributeOptions: []
        )
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
            throw NSError(domain: "dev.tranquility.dictation", code: 1, userInfo: nil)
        }
        try await analyzer.prepareToAnalyze(in: format)
        let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
        return ModernRecognitionRuntime(
            locale: locale,
            transcriber: transcriber,
            analyzer: analyzer,
            analyzerFormat: format,
            stream: stream,
            continuation: continuation,
            callback: callback,
            userData: userData
        )
    }

    private init(
        locale: Locale,
        transcriber: SpeechTranscriber,
        analyzer: SpeechAnalyzer,
        analyzerFormat: AVAudioFormat,
        stream: AsyncStream<AnalyzerInput>,
        continuation: AsyncStream<AnalyzerInput>.Continuation,
        callback: @escaping @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void,
        userData: UnsafeMutableRawPointer?
    ) {
        self.locale = locale
        self.transcriber = transcriber
        self.analyzer = analyzer
        self.analyzerFormat = analyzerFormat
        self.stream = stream
        self.continuation = continuation
        self.callback = callback
        self.userData = userData
    }

    private func emitEvent(_ fields: [String: Any], terminalEvent: Bool = false) {
        lock.lock()
        if terminalEvent {
            if terminal {
                lock.unlock()
                return
            }
            terminal = true
        } else if terminal {
            lock.unlock()
            return
        }
        lock.unlock()
        guard let cString = jsonCString(fields) else {
            return
        }
        callback(userData, UnsafePointer(cString))
        free(cString)
    }

    private func emitFinal(text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        var fields: [String: Any] = ["type": "final", "text": trimmed]
        if trimmed.isEmpty {
            fields["emptyReason"] = "no-speech"
        }
        emitEvent(fields, terminalEvent: true)
    }

    private func handleError(_ error: Error) {
        let code = modernMapRecognitionError(error)
        if code == "no-speech" {
            emitFinal(text: "")
            return
        }
        emitEvent(["type": "error", "code": code], terminalEvent: true)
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
                        self.emitEvent(["type": "partial", "text": cumulative])
                    }
                }
            } catch {
                self.recordError(error)
                self.handleError(error)
            }
        }
        analyzeTask = Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await self.analyzer.analyzeSequence(self.stream)
            } catch {
                self.recordError(error)
                self.handleError(error)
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

    func append(buffer: AVAudioPCMBuffer) {
        let inputFormat = buffer.format
        if converter == nil {
            converter = AudioBufferConverter(inputFormat: inputFormat, outputFormat: analyzerFormat)
        }
        guard let converted = converter?.convert(buffer) else {
            return
        }
        continuation.yield(AnalyzerInput(buffer: converted))
    }

    func requestStop() {
        lock.lock()
        if stopRequested {
            lock.unlock()
            return
        }
        stopRequested = true
        lock.unlock()
        Task { [weak self] in
            guard let self else { return }
            do {
                let text = try await self.stop()
                self.emitFinal(text: text)
            } catch {
                self.handleError(error)
            }
        }
    }

    private func stop() async throws -> String {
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

    func cancel() {
        lock.lock()
        terminal = true
        stopRequested = true
        lock.unlock()
        continuation.finish()
        analyzeTask?.cancel()
        resultTask?.cancel()
        let analyzer = self.analyzer
        Task {
            await analyzer.cancelAndFinishNow()
        }
    }
}

// MARK: - Language asset preparation (macOS 26+)

@available(macOS 26.0, *)
func modernMapPrepareError(_ error: Error) -> String {
    if error is CancellationError {
        return "canceled"
    }
    let nsError = error as NSError
    switch (nsError.domain, nsError.code) {
    case ("kLSRErrorDomain", 102):
        return "assets-missing"
    case ("kLSRErrorDomain", 301):
        return "canceled"
    case (NSURLErrorDomain, NSURLErrorTimedOut):
        return "timeout"
    case (NSURLErrorDomain, NSURLErrorCancelled):
        return "canceled"
    default:
        return "assets-missing"
    }
}

@available(macOS 26.0, *)
final class ModernPrepareRuntime: @unchecked Sendable {
    private let requestedRaw: String
    private let callback: ModernEventCallback
    private let userData: UnsafeMutableRawPointer?
    private let emitLock = NSLock()
    private let stateLock = NSLock()
    private let reservationCondition = NSCondition()
    private var task: Task<Void, Never>?
    private var terminal = false
    private var lastPercent = -1
    private var eventLocale: String
    private var reservationLocale: Locale?
    private var releasingReservation = false

    init(
        requestedRaw: String,
        callback: @escaping ModernEventCallback,
        userData: UnsafeMutableRawPointer?
    ) {
        self.requestedRaw = requestedRaw
        self.callback = callback
        self.userData = userData
        self.eventLocale = requestedRaw
    }

    func start() {
        let task = Task { [self] in
            await self.run()
        }
        stateLock.lock()
        self.task = task
        stateLock.unlock()
    }

    func cancel() {
        stateLock.lock()
        let task = self.task
        stateLock.unlock()
        task?.cancel()
    }

    private func currentLocaleId() -> String {
        stateLock.lock()
        defer { stateLock.unlock() }
        return eventLocale
    }

    private func setEventLocale(_ locale: String) {
        stateLock.lock()
        eventLocale = locale
        stateLock.unlock()
    }

    private func setReservationLocale(_ locale: Locale) {
        reservationCondition.lock()
        reservationLocale = locale
        reservationCondition.unlock()
    }

    private func takeReservationLocaleForRelease() -> Locale? {
        reservationCondition.lock()
        while releasingReservation {
            reservationCondition.wait()
        }
        guard let locale = reservationLocale else {
            reservationCondition.unlock()
            return nil
        }
        reservationLocale = nil
        releasingReservation = true
        reservationCondition.unlock()
        return locale
    }

    private func finishReservationRelease() {
        reservationCondition.lock()
        releasingReservation = false
        reservationCondition.broadcast()
        reservationCondition.unlock()
    }

    private func releaseReservationIfNeeded() async {
        guard let locale = takeReservationLocaleForRelease() else {
            return
        }
        _ = await AssetInventory.release(reservedLocale: locale)
        finishReservationRelease()
    }

    func releaseReservationBlocking() {
        let semaphore = DispatchSemaphore(value: 0)
        Task {
            await self.releaseReservationIfNeeded()
            semaphore.signal()
        }
        semaphore.wait()
    }

    private func sendEvent(_ fields: [String: Any]) {
        guard let pointer = jsonCString(fields) else {
            return
        }
        callback(userData, UnsafePointer(pointer))
        free(pointer)
    }

    private func emitProgress(_ percent: Int) {
        let clamped = min(100, max(0, percent))
        emitLock.lock()
        defer { emitLock.unlock() }
        if terminal || clamped <= lastPercent {
            return
        }
        lastPercent = clamped
        sendEvent([
            "type": "progress",
            "locale": currentLocaleId(),
            "progress": clamped,
        ])
    }

    private func emitTerminal(_ fields: [String: Any]) {
        emitLock.lock()
        defer { emitLock.unlock() }
        if terminal {
            return
        }
        terminal = true
        var payload = fields
        if payload["locale"] == nil {
            payload["locale"] = currentLocaleId()
        }
        sendEvent(payload)
    }

    private static func clampedPercent(_ progress: Progress) -> Int {
        if progress.totalUnitCount > 0 {
            let fraction = Double(progress.completedUnitCount) / Double(progress.totalUnitCount)
            if fraction.isFinite {
                return min(100, max(0, Int((fraction * 100).rounded())))
            }
        }
        let fraction = progress.fractionCompleted
        if fraction.isFinite {
            return min(100, max(0, Int((fraction * 100).rounded())))
        }
        return 0
    }

    private func reserveActiveLocale(_ locale: Locale) async throws -> String? {
        let resolvedId = modernBcp47Identifier(for: locale)
        let reserved = await AssetInventory.reservedLocales
        let alreadyReserved = reserved.contains {
            modernBcp47Identifier(for: $0).caseInsensitiveCompare(resolvedId) == .orderedSame
        }
        if alreadyReserved {
            return nil
        }
        let maximum = AssetInventory.maximumReservedLocales
        if maximum <= 0 || reserved.count >= maximum {
            return "assets-missing"
        }
        let didReserve = try await AssetInventory.reserve(locale: locale)
        if didReserve {
            if Task.isCancelled {
                _ = await AssetInventory.release(reservedLocale: locale)
                return "canceled"
            }
            setReservationLocale(locale)
        }
        return nil
    }

    private func perform() async -> [String: Any] {
        if Task.isCancelled {
            return ["type": "error", "code": "canceled"]
        }
        let requested = modernRequestedLocale(for: requestedRaw)
        guard SpeechTranscriber.isAvailable,
              let resolved = await SpeechTranscriber.supportedLocale(equivalentTo: requested) else {
            return ["type": "error", "code": "locale-unsupported"]
        }
        let resolvedId = modernBcp47Identifier(for: resolved)
        setEventLocale(resolvedId)
        if Task.isCancelled {
            return ["type": "error", "code": "canceled"]
        }
        emitProgress(0)
        let transcriber = SpeechTranscriber(
            locale: resolved,
            transcriptionOptions: [],
            reportingOptions: [.volatileResults],
            attributeOptions: []
        )
        let status = await AssetInventory.status(forModules: [transcriber])
        if Task.isCancelled {
            return ["type": "error", "code": "canceled"]
        }
        switch status {
        case .installed:
            emitProgress(100)
            return ["type": "installed"]
        case .unsupported:
            return ["type": "error", "code": "locale-unsupported"]
        case .downloading:
            return ["type": "error", "code": "assets-downloading"]
        case .supported:
            break
        @unknown default:
            return ["type": "error", "code": "locale-unsupported"]
        }

        do {
            if let reserveError = try await reserveActiveLocale(resolved) {
                return ["type": "error", "code": reserveError]
            }
        } catch {
            return ["type": "error", "code": modernMapPrepareError(error)]
        }
        if Task.isCancelled {
            return ["type": "error", "code": "canceled"]
        }

        let installationRequest: AssetInstallationRequest?
        do {
            installationRequest = try await AssetInventory.assetInstallationRequest(
                supporting: [transcriber]
            )
        } catch {
            return ["type": "error", "code": modernMapPrepareError(error)]
        }
        if Task.isCancelled {
            return ["type": "error", "code": "canceled"]
        }
        guard let request = installationRequest else {
            let latest = await AssetInventory.status(forModules: [transcriber])
            if latest == .installed {
                emitProgress(100)
                return ["type": "installed"]
            }
            if latest == .downloading {
                return ["type": "error", "code": "assets-downloading"]
            }
            return ["type": "error", "code": "assets-missing"]
        }

        if Task.isCancelled {
            return ["type": "error", "code": "canceled"]
        }
        let progressTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                self.emitProgress(Self.clampedPercent(request.progress))
                do {
                    try await Task.sleep(nanoseconds: 200_000_000)
                } catch {
                    break
                }
            }
        }
        do {
            try await withTaskCancellationHandler(
                operation: { try await request.downloadAndInstall() },
                onCancel: { progressTask.cancel() }
            )
        } catch {
            progressTask.cancel()
            await progressTask.value
            return ["type": "error", "code": modernMapPrepareError(error)]
        }
        progressTask.cancel()
        await progressTask.value
        if Task.isCancelled {
            return ["type": "error", "code": "canceled"]
        }
        emitProgress(100)
        return ["type": "installed"]
    }

    private func run() async {
        let event = await perform()
        await releaseReservationIfNeeded()
        emitTerminal(event)
    }
}

@_cdecl("tranquility_modern_prepare_start")
public func tranquilityModernPrepareStart(
    _ localePtr: UnsafePointer<CChar>?,
    _ callback: @escaping @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void,
    _ userData: UnsafeMutableRawPointer?
) -> UnsafeMutableRawPointer? {
    let requestedRaw = localePtr.map { String(cString: $0) } ?? "auto"
    if #available(macOS 26.0, *) {
        let runtime = ModernPrepareRuntime(
            requestedRaw: requestedRaw,
            callback: callback,
            userData: userData
        )
        runtime.start()
        return Unmanaged.passRetained(runtime).toOpaque()
    }
    setModernLastError("unsupported-os")
    return nil
}

@_cdecl("tranquility_modern_prepare_cancel")
public func tranquilityModernPrepareCancel(_ handle: UnsafeMutableRawPointer?) {
    if #available(macOS 26.0, *) {
        guard let handle else { return }
        let runtime = Unmanaged<ModernPrepareRuntime>.fromOpaque(handle).takeUnretainedValue()
        runtime.cancel()
    }
}

@_cdecl("tranquility_modern_prepare_dispose")
public func tranquilityModernPrepareDispose(_ handle: UnsafeMutableRawPointer?) {
    if #available(macOS 26.0, *) {
        guard let handle else { return }
        Unmanaged<ModernPrepareRuntime>.fromOpaque(handle).release()
    }
}

@_cdecl("tranquility_modern_prepare_release_reservation")
public func tranquilityModernPrepareReleaseReservation(_ handle: UnsafeMutableRawPointer?) {
    if #available(macOS 26.0, *) {
        guard let handle else { return }
        let runtime = Unmanaged<ModernPrepareRuntime>.fromOpaque(handle).takeUnretainedValue()
        runtime.releaseReservationBlocking()
    }
}

final class CreateResultBox: @unchecked Sendable {
    private let lock = NSLock()
    private var runtime: Any?
    private var errorCode: String?

    func setRuntime(_ value: Any) {
        lock.lock()
        runtime = value
        lock.unlock()
    }

    func setError(_ code: String) {
        lock.lock()
        errorCode = code
        lock.unlock()
    }

    func getRuntime() -> Any? {
        lock.lock()
        defer { lock.unlock() }
        return runtime
    }

    func getError() -> String? {
        lock.lock()
        defer { lock.unlock() }
        return errorCode
    }
}

@available(macOS 26.0, *)
private func modernCreateImpl(
    localeId: String,
    callback: @escaping @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void,
    userData: UnsafeMutableRawPointer?
) -> UnsafeMutableRawPointer? {
    let locale = Locale(identifier: localeId)
    let box = CreateResultBox()
    let semaphore = DispatchSemaphore(value: 0)
    Task {
        do {
            let runtime = try await ModernRecognitionRuntime.prepare(
                locale: locale,
                callback: callback,
                userData: userData
            )
            runtime.start()
            box.setRuntime(runtime)
        } catch {
            box.setError(modernMapRecognitionError(error))
        }
        semaphore.signal()
    }
    semaphore.wait()
    if let runtime = box.getRuntime() as? ModernRecognitionRuntime {
        return Unmanaged.passRetained(runtime).toOpaque()
    }
    setModernLastError(box.getError() ?? "recognition-failed")
    return nil
}

@_cdecl("tranquility_modern_create")
public func tranquilityModernCreate(
    _ localePtr: UnsafePointer<CChar>?,
    _ callback: @escaping @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void,
    _ userData: UnsafeMutableRawPointer?
) -> UnsafeMutableRawPointer? {
    let localeId = localePtr.map { String(cString: $0) } ?? "en-US"
    if #available(macOS 26.0, *) {
        return modernCreateImpl(localeId: localeId, callback: callback, userData: userData)
    }
    setModernLastError("unsupported-os")
    return nil
}

@_cdecl("tranquility_modern_append_audio")
public func tranquilityModernAppendAudio(
    _ handle: UnsafeMutableRawPointer?,
    _ bufferPtr: UnsafeMutableRawPointer?
) {
    if #available(macOS 26.0, *) {
        guard let handle, let bufferPtr else { return }
        let runtime = Unmanaged<ModernRecognitionRuntime>.fromOpaque(handle).takeUnretainedValue()
        let buffer = Unmanaged<AVAudioPCMBuffer>.fromOpaque(bufferPtr).takeUnretainedValue()
        runtime.append(buffer: buffer)
    }
}

@_cdecl("tranquility_modern_stop")
public func tranquilityModernStop(_ handle: UnsafeMutableRawPointer?) {
    if #available(macOS 26.0, *) {
        guard let handle else { return }
        let runtime = Unmanaged<ModernRecognitionRuntime>.fromOpaque(handle).takeUnretainedValue()
        runtime.requestStop()
    }
}

@_cdecl("tranquility_modern_cancel")
public func tranquilityModernCancel(_ handle: UnsafeMutableRawPointer?) {
    if #available(macOS 26.0, *) {
        guard let handle else { return }
        let runtime = Unmanaged<ModernRecognitionRuntime>.fromOpaque(handle).takeUnretainedValue()
        runtime.cancel()
    }
}
