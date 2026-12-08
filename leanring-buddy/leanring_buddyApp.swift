//
//  leanring_buddyApp.swift
//  leanring-buddy
//
//  Entry point for the standalone listing window.
//

import AppKit
import SwiftUI

@main
struct leanring_buddyApp: App {
    @NSApplicationDelegateAdaptor(CompanionAppDelegate.self) var appDelegate

    var body: some Scene {
        // AppKit owns the listing window. This provides SwiftUI's app commands.
        Settings {
            EmptyView()
        }
        .commands {
            CommandGroup(after: .newItem) {
                Button("Hirdetésfeladás…") { ListingWindow.shared.show() }
                    .keyboardShortcut("l", modifiers: [.command, .shift])
            }
            CommandGroup(replacing: .appSettings) {}
        }
    }
}

/// Launches the hirdetésfeladás window directly, with no companion permission checks.
@MainActor
final class CompanionAppDelegate: NSObject, NSApplicationDelegate {
    private var listingStatusItem: NSStatusItem?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.title = "Hirdetésfeladás"
        item.button?.toolTip = "OpenClicky hirdetések"
        item.button?.target = self
        item.button?.action = #selector(showListing)
        listingStatusItem = item
        showListing()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        showListing()
        return true
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        showListing()
    }

    @objc private func showListing() {
        ListingWindow.shared.show()
    }
}
