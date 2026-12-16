import AVFAudio
import Foundation

// Frame tags for length-prefixed stdout protocol:
// [1 byte tag][4 byte big-endian uint32 length][payload]
private let tagMeta: UInt8 = 0x01
private let tagPCM: UInt8 = 0x02
private let tagDone: UInt8 = 0x04

private let coalesceBytes = 4096 * MemoryLayout<Float32>.size

private func writeStderr(_ message: String) {
    if let data = (message + "\n").data(using: .utf8) {
        FileHandle.standardError.write(data)
    }
}

private func writeFrame(tag: UInt8, payload: Data) {
    var header = Data(capacity: 5)
    header.append(tag)
    var len = UInt32(payload.count).bigEndian
    withUnsafeBytes(of: &len) { header.append(contentsOf: $0) }
    FileHandle.standardOutput.write(header)
    if !payload.isEmpty {
        FileHandle.standardOutput.write(payload)
    }
}

private func listVoices() -> Int32 {
    struct VoiceEntry: Encodable {
        let id: String
        let name: String
        let language: String
        let quality: String
        let gender: String?
    }

    let entries: [VoiceEntry] = AVSpeechSynthesisVoice.speechVoices().map { voice in
        let quality: String
        switch voice.quality {
        case .enhanced:
            quality = "enhanced"
        case .premium:
            quality = "premium"
        default:
            quality = "default"
        }

        let gender: String?
        switch voice.gender {
        case .female:
            gender = "female"
        case .male:
            gender = "male"
        default:
            gender = nil
        }

        return VoiceEntry(
            id: voice.identifier,
            name: voice.name,
            language: voice.language,
            quality: quality,
            gender: gender
        )
    }

    do {
        let encoder = JSONEncoder()
        let data = try encoder.encode(entries)
        FileHandle.standardOutput.write(data)
        return 0
    } catch {
        writeStderr("Failed to encode voices: \(error)")
        return 1
    }
}

private func extractMonoFloat32(_ buffer: AVAudioPCMBuffer) -> Data {
    let frameCount = Int(buffer.frameLength)
    guard frameCount > 0 else { return Data() }

    if let floatChannels = buffer.floatChannelData {
        let ptr = floatChannels[0]
        var data = Data(capacity: frameCount * MemoryLayout<Float32>.size)
        for i in 0..<frameCount {
            var bits = ptr[i].bitPattern.littleEndian
            withUnsafeBytes(of: &bits) { data.append(contentsOf: $0) }
        }
        return data
    }

    if let int16Channels = buffer.int16ChannelData {
        let ptr = int16Channels[0]
        var data = Data(capacity: frameCount * MemoryLayout<Float32>.size)
        let scale: Float32 = 1.0 / 32768.0
        for i in 0..<frameCount {
            let sample = max(-1.0, min(1.0, Float32(ptr[i]) * scale))
            var bits = sample.bitPattern.littleEndian
            withUnsafeBytes(of: &bits) { data.append(contentsOf: $0) }
        }
        return data
    }

    if let int32Channels = buffer.int32ChannelData {
        let ptr = int32Channels[0]
        var data = Data(capacity: frameCount * MemoryLayout<Float32>.size)
        let scale: Float32 = 1.0 / 2147483648.0
        for i in 0..<frameCount {
            let sample = max(-1.0, min(1.0, Float32(ptr[i]) * scale))
            var bits = sample.bitPattern.littleEndian
            withUnsafeBytes(of: &bits) { data.append(contentsOf: $0) }
        }
        return data
    }

    return Data()
}

private final class SynthesisDelegate: NSObject, AVSpeechSynthesizerDelegate {
    var finished = false

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        finished = true
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        finished = true
    }
}

private func synthesize(args: [String]) -> Int32 {
    var voiceId: String?
    var speed: Float = 1.0
    var pitch: Float = 1.0

    var idx = 0
    while idx < args.count {
        let arg = args[idx]
        if arg == "--voice", idx + 1 < args.count {
            voiceId = args[idx + 1]
            idx += 2
        } else if arg == "--rate", idx + 1 < args.count {
            speed = Float(args[idx + 1]) ?? 1.0
            idx += 2
        } else if arg == "--pitch", idx + 1 < args.count {
            pitch = Float(args[idx + 1]) ?? 1.0
            idx += 2
        } else {
            idx += 1
        }
    }

    let stdinData = FileHandle.standardInput.readDataToEndOfFile()
    guard let text = String(data: stdinData, encoding: .utf8), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        writeStderr("No UTF-8 text provided on stdin.")
        return 1
    }

    let utterance = AVSpeechUtterance(string: text)
    if let voiceId, let voice = AVSpeechSynthesisVoice(identifier: voiceId) {
        utterance.voice = voice
    }
    let scaledRate = AVSpeechUtteranceDefaultSpeechRate * speed
    utterance.rate = max(AVSpeechUtteranceMinimumSpeechRate, min(AVSpeechUtteranceMaximumSpeechRate, scaledRate))
    utterance.pitchMultiplier = max(0.5, min(2.0, pitch))

    let synth = AVSpeechSynthesizer()
    let delegate = SynthesisDelegate()
    synth.delegate = delegate

    let stateLock = NSLock()
    var sentMeta = false
    var pendingPCM = Data(capacity: coalesceBytes)
    var done = false
    var finalized = false

    synth.write(utterance) { buffer in
        guard let pcmBuffer = buffer as? AVAudioPCMBuffer else {
            return
        }
        stateLock.lock()
        defer { stateLock.unlock() }
        if finalized {
            return
        }
        if pcmBuffer.frameLength == 0 {
            done = true
            return
        }
        if !sentMeta {
            let sampleRate = Int(pcmBuffer.format.sampleRate.rounded())
            let metaJSON = "{\"sample_rate\":\(sampleRate),\"channels\":1,\"encoding\":\"f32le\"}"
            if let metaData = metaJSON.data(using: .utf8) {
                writeFrame(tag: tagMeta, payload: metaData)
            }
            sentMeta = true
        }

        let chunk = extractMonoFloat32(pcmBuffer)
        if !chunk.isEmpty {
            pendingPCM.append(chunk)
            if pendingPCM.count >= coalesceBytes {
                writeFrame(tag: tagPCM, payload: pendingPCM)
                pendingPCM.removeAll(keepingCapacity: true)
            }
        }
    }

    while true {
        stateLock.lock()
        let isDone = done || delegate.finished
        stateLock.unlock()
        if isDone {
            break
        }
        RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.02))
    }

    stateLock.lock()
    finalized = true
    if !pendingPCM.isEmpty {
        writeFrame(tag: tagPCM, payload: pendingPCM)
        pendingPCM.removeAll()
    }
    writeFrame(tag: tagDone, payload: Data())
    stateLock.unlock()
    return 0
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let subcommand = arguments.first else {
    writeStderr("Usage: tranquility-avspeech <voices|synthesize> [options]")
    exit(2)
}

switch subcommand {
case "voices":
    exit(listVoices())
case "synthesize":
    exit(synthesize(args: Array(arguments.dropFirst())))
default:
    writeStderr("Unknown subcommand: \(subcommand)")
    exit(2)
}
