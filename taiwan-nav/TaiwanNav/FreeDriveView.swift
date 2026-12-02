import SwiftUI
import Combine

/// 不導航，只看車速、測速點和超速警告（可以搭配 Google Maps 或 Apple 地圖一起用，App 切到背景仍會用語音提醒）
struct FreeDriveView: View {
    @Environment(\.dismiss) private var dismiss
    @StateObject private var engine: CameraAlertEngine
    @ObservedObject private var location = LocationService.shared

    init(store: SpeedCameraStore) {
        _engine = StateObject(wrappedValue: CameraAlertEngine(store: store))
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            DriveHUDView(engine: engine, compact: false)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            Button { dismiss() } label: {
                Image(systemName: "xmark.circle.fill").font(.largeTitle).foregroundColor(.gray)
            }
            .padding()
        }
        .onReceive(location.$location.compactMap { $0 }) { loc in
            // 沒有導航路線就沒有道路限速，只用測速點的限速
            engine.update(location: loc, roadLimitKmh: nil)
        }
        .onAppear {
            LocationService.shared.setBackgroundUpdates(true)
            UIApplication.shared.isIdleTimerDisabled = true
        }
        .onDisappear {
            engine.reset()
            LocationService.shared.setBackgroundUpdates(false)
            UIApplication.shared.isIdleTimerDisabled = false
        }
    }
}
