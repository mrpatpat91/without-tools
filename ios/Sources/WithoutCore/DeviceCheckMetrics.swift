import Foundation

/// Converts a momentary microphone RMS sample into a display-only meter value.
/// The device test never retains an audio buffer, records audio, or writes a file.
public enum DeviceCheckMetrics {
    public static let floorDecibels = -60.0
    /// This exact Float boundary avoids a display flicker from binary rounding
    /// around -60 dB (`0.001` RMS is the floor, not a faint positive level).
    public static let floorRMS: Float = 0.001

    public static func normalizedLevel(rms: Float) -> Double {
        guard rms.isFinite, rms > floorRMS else { return 0 }
        let decibels = 20 * log10(Double(rms))
        guard decibels.isFinite else { return 0 }
        return min(1, max(0, (decibels - floorDecibels) / -floorDecibels))
    }
}
