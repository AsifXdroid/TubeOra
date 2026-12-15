// SPDX-License-Identifier: GPL-3.0-or-later

const COMMANDS: &[&str] = &[
    "search_suggestions",
    "search",
    "home_feed",
    "video_details",
    "player_streams",
    "channel_videos",
    "bg_service_update",
    "bg_service_stop",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
