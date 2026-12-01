package dev.khong.workbench.domain;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * URL canonicalization, portal classification, and deterministic ID/key builders
 * matching career-ops/data/workbench/parser.mjs & add-job-service.mjs.
 */
public final class UrlCanonicalizer {

    private static final Pattern SEEK_PATTERN = Pattern.compile(
            "^https?://(?:sg\\.jobstreet\\.com|www\\.seek\\.com\\.au|au\\.seek\\.com)/job/(\\d+)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern WFA_PATTERN = Pattern.compile(
            "workforceaustralia\\.gov\\.au/individuals/jobs/details/(\\d+)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern LI_PATTERN = Pattern.compile(
            "linkedin\\.com/jobs/view/(?:[^/?#]*-)?(\\d+)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern LINKEDIN_HOST_PATTERN = Pattern.compile("linkedin\\.com", Pattern.CASE_INSENSITIVE);
    private static final Pattern WFA_HOST_PATTERN = Pattern.compile("workforceaustralia\\.gov\\.au", Pattern.CASE_INSENSITIVE);
    private static final Pattern GREENHOUSE_HOST_PATTERN = Pattern.compile("greenhouse\\.io", Pattern.CASE_INSENSITIVE);
    private static final Pattern BRACKETS_PATTERN = Pattern.compile("\\[[^\\]]+\\]");
    private static final Pattern NON_ALNUM_PATTERN = Pattern.compile("[^a-z0-9]+");
    private static final Pattern UNDISCLOSED_PATTERN = Pattern.compile("undisclosed|private advertiser", Pattern.CASE_INSENSITIVE);

    private UrlCanonicalizer() {}

    /** Validate that rawUrl is an http(s) URL, throwing IllegalArgumentException on failure. */
    public static URI validateHttpUrl(String rawUrl) {
        String trimmed = rawUrl == null ? "" : rawUrl.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalArgumentException("Job URL is required.");
        }
        URI parsed;
        try {
            parsed = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Invalid URL: " + trimmed, ex);
        }
        String scheme = parsed.getScheme() == null ? "" : parsed.getScheme().toLowerCase(Locale.ROOT);
        if ((!"http".equals(scheme) && !"https".equals(scheme)) || parsed.getHost() == null || parsed.getHost().isBlank()) {
            throw new IllegalArgumentException("URL must use http or https: " + trimmed);
        }
        return parsed;
    }

    /** Normalize SEEK / Jobstreet / Workforce AU / LinkedIn / ATS URLs cleanly. */
    public static NormalizedUrl normalizeSeekUrl(String rawUrl) {
        String cleaned = rawUrl == null ? "" : rawUrl.trim();
        Matcher seekMatch = SEEK_PATTERN.matcher(cleaned);
        if (seekMatch.find()) {
            String seekId = seekMatch.group(1);
            String label = cleaned.contains("au.seek.com") ? "SEEK Grads" : "SEEK";
            return new NormalizedUrl("https://www.seek.com.au/job/" + seekId, "SEEK", label, seekId);
        }
        if (WFA_HOST_PATTERN.matcher(cleaned).find()) {
            return new NormalizedUrl(cleaned, "Workforce AU", "Workforce AU", null);
        }
        if (LINKEDIN_HOST_PATTERN.matcher(cleaned).find()) {
            return new NormalizedUrl(cleaned, "LinkedIn", "LinkedIn", null);
        }
        if (GREENHOUSE_HOST_PATTERN.matcher(cleaned).find()) {
            return new NormalizedUrl(cleaned, "ATS", "Greenhouse", null);
        }
        return new NormalizedUrl(cleaned, "Other", "Portal", null);
    }

    /** Extract numeric Workforce Australia job ID if present in url. */
    public static String extractWfaId(String url) {
        if (url == null) return null;
        Matcher m = WFA_PATTERN.matcher(url);
        return m.find() ? m.group(1) : null;
    }

    /** Extract numeric LinkedIn job ID if present in url. */
    public static String extractLiId(String url) {
        if (url == null) return null;
        Matcher m = LI_PATTERN.matcher(url);
        return m.find() ? m.group(1) : null;
    }

    /** Produce deterministic job primary key matching parser.mjs makeJobId(). */
    public static String makeJobId(String seekId, String portal, String url, String company, String role) {
        if (seekId != null && !seekId.isEmpty()) return "seek-" + seekId;
        String wfaId = extractWfaId(url);
        if (wfaId != null) return "wfa-" + wfaId;
        String liId = extractLiId(url);
        if (liId != null) return "li-" + liId;
        String rawSlug = (portal == null ? "job" : portal).toLowerCase(Locale.ROOT);
        String portalSlug = NON_ALNUM_PATTERN.matcher(rawSlug).replaceAll("");
        if (portalSlug.isEmpty()) portalSlug = "job";
        String keyInput = (url != null && !url.isEmpty()) ? url : (safe(company) + "::" + safe(role));
        return portalSlug + "-" + sha1Hex12(keyInput);
    }

    /** Normalized deduplication key "<company>::<role>" (brackets stripped). */
    public static String normKey(String company, String role) {
        String c = NON_ALNUM_PATTERN.matcher(safe(company).toLowerCase(Locale.ROOT)).replaceAll(" ").trim();
        String rNoBrackets = BRACKETS_PATTERN.matcher(safe(role).toLowerCase(Locale.ROOT)).replaceAll("");
        String r = NON_ALNUM_PATTERN.matcher(rNoBrackets).replaceAll(" ").trim();
        return c + "::" + r;
    }

    public static boolean isUndisclosedCompany(String company) {
        return company != null && UNDISCLOSED_PATTERN.matcher(company).find();
    }

    public static String stripTrailingSlash(String url) {
        return safe(url).replaceAll("/+$", "");
    }

    public static String stripQueryAndTrailingSlash(String url) {
        return safe(url).replaceAll("[?#].*$", "").replaceAll("/+$", "");
    }

    private static String sha1Hex12(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest).substring(0, 12);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-1 unavailable", e);
        }
    }

    private static String safe(String s) {
        return s == null ? "" : s;
    }
}
