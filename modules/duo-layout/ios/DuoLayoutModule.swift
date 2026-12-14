import ExpoModulesCore
import UIKit

public class DuoLayoutModule: Module {
  private var hingeInteraction: UIInteraction?
  private var lastHinge: [String: Any] = ["available": false, "status": "unknown"]
  private var regionTimer: Timer?
  private var lastRegions: [[String: Double]] = []

  public func definition() -> ModuleDefinition {
    Name("DuoLayout")

    Events("onHingeChange", "onReservedRegionsChange")

    // Frames are in root-view points and include the region margins. Only
    // active regions are returned, so the list is empty on every device
    // without a sensor bar and on iOS < 27.1.
    AsyncFunction("getOcclusionRegions") { () -> [[String: Double]] in
      Self.occlusionRegions()
    }.runOnQueue(.main)

    // UIKit (iOS 27.2 SDK) offers no change notification for reserved
    // regions, yet the camera region grows into a Dynamic Island during a
    // Live Activity. While JS listens, the regions are polled once a second
    // and a change is sent as onReservedRegionsChange.
    OnStartObserving("onReservedRegionsChange") {
      DispatchQueue.main.async {
        self.lastRegions = Self.occlusionRegions()
        self.regionTimer?.invalidate()
        self.regionTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
          guard let self else { return }
          let regions = Self.occlusionRegions()
          if regions != self.lastRegions {
            self.lastRegions = regions
            self.sendEvent("onReservedRegionsChange", ["regions": regions])
          }
        }
      }
    }

    OnStopObserving("onReservedRegionsChange") {
      DispatchQueue.main.async {
        self.regionTimer?.invalidate()
        self.regionTimer = nil
      }
    }

    // Resolves with the current hinge state; later changes arrive as
    // onHingeChange. A device without a hinge never reports one.
    AsyncFunction("startHingeUpdates") { () -> [String: Any] in
      guard #available(iOS 27.1, *) else {
        return self.lastHinge
      }
      if self.hingeInteraction == nil, let view = Self.keyWindow()?.rootViewController?.view {
        let interaction = UIHingeInteraction { [weak self] _, update in
          guard let self else { return }
          self.lastHinge = Self.describe(update.hinge)
          self.sendEvent("onHingeChange", self.lastHinge)
        }
        view.addInteraction(interaction)
        self.hingeInteraction = interaction
      }
      return self.lastHinge
    }.runOnQueue(.main)
  }

  // Main thread only.
  private static func occlusionRegions() -> [[String: Double]] {
    guard #available(iOS 27.1, *), let view = keyWindow()?.rootViewController?.view else {
      return []
    }
    return view.reservedRegions(kind: .occlusion).map { region in
      [
        "x": region.frame.minX,
        "y": region.frame.minY,
        "width": region.frame.width,
        "height": region.frame.height,
        "marginTop": region.margins.top,
        "marginLeft": region.margins.left,
        "marginBottom": region.margins.bottom,
        "marginRight": region.margins.right,
      ]
    }
  }

  private static func keyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let windows = scenes.flatMap { $0.windows }
    return windows.first { $0.isKeyWindow } ?? windows.first
  }

  @available(iOS 27.1, *)
  private static func describe(_ hinge: UIHinge?) -> [String: Any] {
    guard let hinge else {
      return ["available": false, "status": "unknown"]
    }
    let status: String
    switch hinge.status {
    case .closed: status = "closed"
    case .partiallyOpen: status = "partiallyOpen"
    case .fullyOpen: status = "fullyOpen"
    default: status = "unknown"
    }
    return ["available": true, "status": status]
  }
}
