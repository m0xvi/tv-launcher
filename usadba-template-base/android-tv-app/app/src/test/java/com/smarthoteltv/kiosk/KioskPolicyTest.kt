package com.smarthoteltv.kiosk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class KioskPolicyTest {
    private val server = "https://tv.hotel.example"

    @Test
    fun trustsOnlyTheConfiguredOrigin() {
        assertTrue(KioskPolicy.isTrusted("https://tv.hotel.example/tv/room-1", server))
        assertTrue(KioskPolicy.isTrusted("https://TV.hotel.example:443/pair", server))
        assertFalse(KioskPolicy.isTrusted("http://tv.hotel.example/tv/room-1", server)) // downgrade
        assertFalse(KioskPolicy.isTrusted("https://tv.hotel.example.evil.example/tv/x", server))
        assertFalse(KioskPolicy.isTrusted("https://evil.example/?u=https://tv.hotel.example", server))
        assertFalse(KioskPolicy.isTrusted("https://tv.hotel.example@evil.example/", server))
        assertFalse(KioskPolicy.isTrusted("https://tv.hotel.example:8443/", server))
        assertFalse(KioskPolicy.isTrusted("javascript:alert(1)", server))
        assertFalse(KioskPolicy.isTrusted("file:///sdcard/x.html", server))
        assertFalse(KioskPolicy.isTrusted(null, server))
        assertFalse(KioskPolicy.isTrusted("https://tv.hotel.example/", "not a url"))
    }

    @Test
    fun debugEmulatorServerKeepsItsPort() {
        val debug = "http://10.0.2.2:3001"
        assertTrue(KioskPolicy.isTrusted("http://10.0.2.2:3001/tv/a", debug))
        assertFalse(KioskPolicy.isTrusted("http://10.0.2.2:3002/tv/a", debug))
    }

    @Test
    fun domainPilotUsesExactOriginAndDoesNotTrustOldIp() {
        val pilot = "http://tv.agroup.local:3001"
        assertTrue(KioskPolicy.isTrusted("http://tv.agroup.local:3001/tv/room-1", pilot))
        assertFalse(KioskPolicy.isTrusted("http://10.11.99.142:3001/tv/room-1", pilot))
        assertFalse(KioskPolicy.isTrusted("http://tv.agroup.local:3002/tv/room-1", pilot))
        assertFalse(KioskPolicy.isTrusted("http://evil.tv.agroup.local:3001/tv/room-1", pilot))
        assertEquals("http://tv.agroup.local:3001/pair?platform=smart-tv", KioskPolicy.startUrl("http://10.11.99.142:3001/tv/room-1", pilot))
        assertEquals("tv-offline/index.html", KioskPolicy.bundledAssetPath("http://tv.agroup.local:3001/tv/room-1", pilot, "GET", true))
    }

    @Test
    fun onlyTvPagesOnTheServerAreSavedForReboot() {
        assertTrue(KioskPolicy.isPairedTvPage("https://tv.hotel.example/tv/mini-duplex-101", server))
        assertFalse(KioskPolicy.isPairedTvPage("https://tv.hotel.example/admin", server))
        assertFalse(KioskPolicy.isPairedTvPage("https://tv.hotel.example/pair?platform=smart-tv", server))
        assertFalse(KioskPolicy.isPairedTvPage("https://evil.example/tv/mini-duplex-101", server))
    }

    @Test
    fun startUrlFallsBackToPairing() {
        assertEquals("https://tv.hotel.example/tv/r1", KioskPolicy.startUrl("https://tv.hotel.example/tv/r1", server))
        assertEquals("https://tv.hotel.example/pair?platform=smart-tv", KioskPolicy.startUrl(null, server))
        // A page saved by an older build that pointed elsewhere is not reopened.
        assertEquals(
            "https://tv.hotel.example/pair?platform=smart-tv",
            KioskPolicy.startUrl("http://10.0.2.2:3001/tv/r1", server)
        )
    }

    @Test
    fun offlineBundleIsConfinedToPilotAndPublicFrontendPaths() {
        assertEquals("tv-offline/index.html", KioskPolicy.bundledAssetPath("https://tv.hotel.example/tv/room-1", server, "GET", true))
        assertEquals("tv-offline/index.html", KioskPolicy.bundledAssetPath("https://tv.hotel.example/pair?platform=smart-tv", server, "GET", true))
        assertEquals("tv-offline/assets/app.js", KioskPolicy.bundledAssetPath("https://tv.hotel.example/assets/app.js", server, "GET", true))
        assertNull(KioskPolicy.bundledAssetPath("https://tv.hotel.example/assets/../secret", server, "GET", true))
        assertNull(KioskPolicy.bundledAssetPath("https://tv.hotel.example/assets/%2e%2e/secret", server, "GET", true))
        assertNull(KioskPolicy.bundledAssetPath("https://tv.hotel.example/api/tv/room-1", server, "GET", true))
        assertNull(KioskPolicy.bundledAssetPath("https://tv.hotel.example/api/media/id", server, "GET", true))
        assertNull(KioskPolicy.bundledAssetPath("https://tv.hotel.example/admin", server, "GET", true))
        assertNull(KioskPolicy.bundledAssetPath("https://evil.example/assets/app.js", server, "GET", true))
        assertNull(KioskPolicy.bundledAssetPath("https://tv.hotel.example/assets/app.js", server, "POST", true))
        assertNull(KioskPolicy.bundledAssetPath("https://tv.hotel.example/tv/room-1", server, "GET", false))
    }

    @Test
    fun packageNamesAreValidated() {
        assertTrue(KioskPolicy.isValidPackageName("com.netflix.ninja"))
        assertTrue(KioskPolicy.isValidPackageName("com.google.android.youtube.tv"))
        assertFalse(KioskPolicy.isValidPackageName("netflix"))
        assertFalse(KioskPolicy.isValidPackageName("com.evil;rm -rf"))
        assertFalse(KioskPolicy.isValidPackageName("../../etc"))
        assertFalse(KioskPolicy.isValidPackageName(""))
        assertFalse(KioskPolicy.isValidPackageName(null))
    }

    @Test
    fun onlyTheSeparatePilotPackageIdentifiesAsPilot() {
        assertTrue(KioskPolicy.isPilotApplication("com.smarthoteltv.kiosk.pilot"))
        assertFalse(KioskPolicy.isPilotApplication("com.smarthoteltv.kiosk"))
        assertFalse(KioskPolicy.isPilotApplication("com.example.pilot"))
    }

    @Test
    fun heldRemoteKeyDoesNotGenerateAdditionalMoves() {
        assertTrue(KioskPolicy.shouldForwardKeyDown(0))
        assertFalse(KioskPolicy.shouldForwardKeyDown(1))
        assertFalse(KioskPolicy.shouldForwardKeyDown(5))
    }

    @Test
    fun remoteKeysMapToTheKeysTheTvPageHandles() {
        assertEquals("ArrowUp", KioskPolicy.jsKeyFor(KioskPolicy.KEYCODE_DPAD_UP))
        assertEquals("ArrowDown", KioskPolicy.jsKeyFor(KioskPolicy.KEYCODE_DPAD_DOWN))
        assertEquals("ArrowLeft", KioskPolicy.jsKeyFor(KioskPolicy.KEYCODE_DPAD_LEFT))
        assertEquals("ArrowRight", KioskPolicy.jsKeyFor(KioskPolicy.KEYCODE_DPAD_RIGHT))
        assertEquals("Enter", KioskPolicy.jsKeyFor(KioskPolicy.KEYCODE_DPAD_CENTER))
        assertEquals("Enter", KioskPolicy.jsKeyFor(KioskPolicy.KEYCODE_ENTER))
        assertEquals("Escape", KioskPolicy.jsKeyFor(KioskPolicy.KEYCODE_BACK))
        assertNull(KioskPolicy.jsKeyFor(82)) // MENU is left to the system
    }
}
