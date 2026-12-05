package com.nichigo.api.account;

import org.junit.jupiter.api.Test;

import java.util.Base64;
import java.util.HashSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class AccountTokensTest {
    @Test void tokensAre32RandomBytesUrlSafeAndUnique() {
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < 200; i++) {
            String token = AccountTokens.newToken();
            assertTrue(token.matches("[A-Za-z0-9_-]{43}"), token);
            assertEquals(32, Base64.getUrlDecoder().decode(token).length);
            assertTrue(seen.add(token));
        }
    }

    @Test void hashIsSha256HexAndDoesNotContainTheToken() {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", AccountTokens.hash("abc"));
        String token = AccountTokens.newToken();
        assertEquals(64, AccountTokens.hash(token).length());
        assertFalse(AccountTokens.hash(token).contains(token));
    }
}
