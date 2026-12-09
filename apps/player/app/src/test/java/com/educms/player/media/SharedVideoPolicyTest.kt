package com.educms.player.media

import android.media.MediaCodec
import org.junit.Assert.*
import org.junit.Test

class SharedVideoPolicyTest {
    @Test fun opaqueSurfaceFramesAreNotDiscardedBecauseSizeIsZero() {
        assertTrue(SharedVideoCodecPolicy.render(0,0))
        assertTrue(SharedVideoCodecPolicy.render(42,MediaCodec.BUFFER_FLAG_END_OF_STREAM))
        assertFalse(SharedVideoCodecPolicy.render(0,MediaCodec.BUFFER_FLAG_END_OF_STREAM))
        assertFalse(SharedVideoCodecPolicy.render(42,MediaCodec.BUFFER_FLAG_CODEC_CONFIG))
    }
    @Test fun publicOutputRotationMatchesEachPhysicalSurfaceWithoutDoubleRotation() {
        assertEquals(0,SharedVideoTransform.degrees("PORTRAIT",0,1080,1920))
        assertEquals(90,SharedVideoTransform.degrees("PORTRAIT",0,1920,1080))
        assertEquals(180,SharedVideoTransform.degrees("PORTRAIT",90,1920,1080))
        assertEquals(270,SharedVideoTransform.degrees("LANDSCAPE",0,1080,1920))
        assertEquals(0,SharedVideoTransform.degrees("LANDSCAPE",90,1080,1920))
        assertEquals(270,SharedVideoTransform.degrees("AUTO",270,1920,1080))
    }
    @Test fun pagesCannotCommitAnotherFaceOrRetiredSession() {
        val gate = SharedVideoCommitGate("pair",setOf(0,1))
        assertFalse(gate.commit(2,"pair"))
        assertFalse(gate.commit(1,"retired"))
        assertFalse(gate.commit(0,"pair"))
        assertFalse(gate.commit(0,"pair"))
        assertTrue(gate.commit(1,"pair"))
        assertFalse(gate.commit(1,"pair"))
    }
    @Test fun softwareDecoderDoesNotPretendToBeAHardwareFix() {
        assertTrue(SharedVideoCodecPolicy.hardwareName("OMX.rk.video_decoder.avc"))
        assertTrue(SharedVideoCodecPolicy.hardwareName("c2.vendor.avc.decoder"))
        assertFalse(SharedVideoCodecPolicy.hardwareName("OMX.google.h264.decoder"))
        assertFalse(SharedVideoCodecPolicy.hardwareName("c2.android.avc.decoder"))
        assertFalse(SharedVideoCodecPolicy.hardwareName("OMX.vendor.sw.avc.decoder"))
        assertFalse(SharedVideoCodecPolicy.hardwareName("unknown"))
    }
    @Test fun mediaOriginAllowsOnlyExactStorageWithoutCredentialForwarding() {
        val origin="https://bhdaxzfalaycfopvcopm.supabase.co"
        assertTrue(SharedVideoSourcePolicy.allowed("$origin/storage/v1/object/public/assets/tenant/file.mp4"))
        for (url in listOf("http://bhdaxzfalaycfopvcopm.supabase.co/storage/v1/object/public/assets/x",
            "$origin.evil.com/storage/v1/object/public/assets/x", "$origin:8443/storage/v1/object/public/assets/x",
            "$origin/storage/v1/object/public/assets/../x", "$origin/storage/v1/object/public/assets/%2e%2e/x",
            "$origin/storage/v1/object/public/other/x", "https://user:pass@bhdaxzfalaycfopvcopm.supabase.co/storage/v1/object/public/assets/x")) {
            assertFalse(url,SharedVideoSourcePolicy.allowed(url))
        }
    }
    @Test fun ourOwnStorageNameIsTheOnlyOtherMediaHost() {
        assertEquals(setOf("bhdaxzfalaycfopvcopm.supabase.co","storage.venue-os.app"),SharedVideoSourcePolicy.MEDIA_HOSTS)
        val origin="https://storage.venue-os.app"
        assertTrue(SharedVideoSourcePolicy.allowed("$origin/storage/v1/object/public/assets/tenant/file.mp4"))
        assertTrue(SharedVideoSourcePolicy.allowed("$origin/storage/v1/object/sign/assets/tenant/file.mp4?token=abc"))
        assertTrue(SharedVideoSourcePolicy.allowed("$origin:443/storage/v1/object/public/assets/tenant/file.mp4"))
        for (url in listOf("http://storage.venue-os.app/storage/v1/object/public/assets/x",
            "$origin.evil.com/storage/v1/object/public/assets/x", "$origin:8443/storage/v1/object/public/assets/x",
            "$origin/storage/v1/object/public/assets/../x", "$origin/storage/v1/object/public/assets/%2e%2e/x",
            "$origin/storage/v1/object/public/other/x", "https://user:pass@storage.venue-os.app/storage/v1/object/public/assets/x",
            "$origin/storage/v1/object/public/assets/x#frag",
            // Exact names only: the apex, a sibling, a deeper name and a look-alike are all refused.
            "https://venue-os.app/storage/v1/object/public/assets/x",
            "https://api.venue-os.app/storage/v1/object/public/assets/x",
            "https://evil.storage.venue-os.app/storage/v1/object/public/assets/x",
            "https://xstorage.venue-os.app/storage/v1/object/public/assets/x",
            "https://storage.venue-os.app.evil.com/storage/v1/object/public/assets/x",
            "https://storage.venue-os.app@evil.com/storage/v1/object/public/assets/x",
            "https://other.supabase.co/storage/v1/object/public/assets/x")) {
            assertFalse(url,SharedVideoSourcePolicy.allowed(url))
        }
    }
    @org.junit.Test fun eosRenderNotificationsCannotProveAdvancingPictures() {
        org.junit.Assert.assertFalse(SharedVideoCodecPolicy.validRenderStamp(1,Long.MAX_VALUE))
        org.junit.Assert.assertFalse(SharedVideoCodecPolicy.validRenderStamp(1,-1))
        org.junit.Assert.assertTrue(SharedVideoCodecPolicy.validRenderStamp(1,0))
    }
    @Test fun apiOriginAndBootstrapSuffixProduceTheSameBoundedRequestRoot() {
        val root="https://api-production-39a1.up.railway.app"
        for (saved in listOf(root,"$root/","$root/api/v1","$root/api/v1/"))
            assertEquals(root,SharedVideoSourcePolicy.apiBase(saved))
        for (saved in listOf("http://api-production-39a1.up.railway.app", "$root/other", "$root/api/v1?x=1", "$root#x", "https://user:pass@api-production-39a1.up.railway.app")) {
            assertTrue(saved,runCatching { SharedVideoSourcePolicy.apiBase(saved) }.isFailure)
        }
    }

}
