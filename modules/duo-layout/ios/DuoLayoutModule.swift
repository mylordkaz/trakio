import ExpoModulesCore
import UIKit

public class DuoLayoutModule: Module {
  private var hingeInteraction: UIInteraction?
  private var lastHinge: [String: Any] = ["available": false, "status": "unknown"]

  public func definition() -> ModuleDefinition {
    Name("DuoLayout")

    Events("onHingeChange")

    // Frames are in root-view points and include the region margins. Only
    // active regions are returned, so the list is empty on every device
    // without a sensor bar and on iOS < 27.1.
    AsyncFunction("getOcclusionRegions") { () -> [[String: Double]] in
      guard #available(iOS 27.1, *), let view = Self.keyWindow()?.rootViewController?.view else {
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
    }.runOnQueue(.main)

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
