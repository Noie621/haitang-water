import SwiftUI

/// 車速、限速、前方測速點的小面板。導航畫面上用 compact，只開測速提醒模式用大版
struct DriveHUDView: View {
    @ObservedObject var engine: CameraAlertEngine
    var compact = true

    var body: some View {
        VStack(spacing: compact ? 6 : 24) {
            HStack(spacing: compact ? 8 : 24) {
                speedBadge
                if let limit = engine.effectiveLimitKmh { limitSign(Int(limit)) }
            }
            if let u = engine.upcoming {
                cameraRow(u)
            }
        }
        .padding(compact ? 8 : 24)
        .background(
            RoundedRectangle(cornerRadius: compact ? 14 : 28)
                .fill(engine.isOverspeed ? Color.red : Color.black.opacity(0.75))
        )
        .animation(.easeInOut(duration: 0.2), value: engine.isOverspeed)
    }

    private var speedBadge: some View {
        VStack(spacing: 0) {
            Text("\(Int(engine.speedKmh.rounded()))")
                .font(.system(size: compact ? 30 : 110, weight: .heavy, design: .rounded))
                .monospacedDigit()
            Text("km/h").font(compact ? .caption2 : .title3)
        }
        .foregroundColor(.white)
        .frame(minWidth: compact ? 56 : 200)
    }

    private func limitSign(_ limit: Int) -> some View {
        let size: CGFloat = compact ? 50 : 150
        return ZStack {
            Circle().fill(Color.white)
            Circle().strokeBorder(Color.red, lineWidth: size * 0.12)
            Text("\(limit)")
                .font(.system(size: size * 0.4, weight: .heavy, design: .rounded))
                .foregroundColor(.black)
        }
        .frame(width: size, height: size)
    }

    private func cameraRow(_ u: CameraAlertEngine.Upcoming) -> some View {
        HStack(spacing: 6) {
            Image(systemName: "camera.fill")
            Text(u.distance >= 1000
                 ? String(format: "%.1f km", u.distance / 1000)
                 : "\(Int(u.distance)) m")
                .monospacedDigit()
        }
        .font(compact ? .footnote.bold() : .largeTitle.bold())
        .foregroundColor(.yellow)
    }
}
