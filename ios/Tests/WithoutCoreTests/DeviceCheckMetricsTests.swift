import Testing
@testable import WithoutCore

struct DeviceCheckMetricsTests {
    @Test
    func normalizesFiniteMomentaryLevels() {
        #expect(DeviceCheckMetrics.normalizedLevel(rms: 0) == 0)
        #expect(DeviceCheckMetrics.normalizedLevel(rms: -0.1) == 0)
        #expect(DeviceCheckMetrics.normalizedLevel(rms: .nan) == 0)
        #expect(DeviceCheckMetrics.normalizedLevel(rms: DeviceCheckMetrics.floorRMS) == 0)
        #expect(DeviceCheckMetrics.normalizedLevel(rms: DeviceCheckMetrics.floorRMS.nextUp) > 0)
        #expect(abs(DeviceCheckMetrics.normalizedLevel(rms: 0.1) - (2.0 / 3.0)) < 0.0001)
        #expect(DeviceCheckMetrics.normalizedLevel(rms: 1) == 1)
    }
}
