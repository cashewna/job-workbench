package dev.khong.workbench.domain;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Parses annual salary or daily/hourly rate figures from SEEK/WFA salary strings and JD bullets.
 * Exact parity with career-ops/data/workbench/parser.mjs parseCompBand().
 */
public final class CompBandParser {

    private static final Pattern TYPO_102K = Pattern.compile("\\$(\\d{5,6})\\.0k\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern DAILY_MATCH = Pattern.compile(
            "\\$?\\s*(\\d{3,4}(?:,\\d{3})?)\\s*(?:[-\\u2013to]+\\s*\\$?\\s*(\\d{3,4}(?:,\\d{3})?))?\\s*(?:p\\.?d\\.?|per\\s+day|/day)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern UP_TO_DAILY = Pattern.compile("up\\s+to\\s+\\$\\s*(1,\\d{3}|\\d{3})\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern DAY_SUPER_CONTRACT = Pattern.compile("day|super|contract", Pattern.CASE_INSENSITIVE);
    private static final Pattern ANNUAL_HINT = Pattern.compile("k\\b|per\\s+year|p\\.?a", Pattern.CASE_INSENSITIVE);
    private static final Pattern K_NUMS = Pattern.compile("\\$\\s*(\\d{2,3})\\s*k\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern FULL_NUMS = Pattern.compile("(?:\\$|AUD\\s*)(\\d{2,3},\\d{3}|\\d{5,6})\\b", Pattern.CASE_INSENSITIVE);

    private CompBandParser() {}

    public static CompBand parse(String text) {
        if (text == null || text.isEmpty()) {
            return new CompBand("unknown", "");
        }

        String normalized = TYPO_102K.matcher(text).replaceAll("\\$$1");

        double maxDaily = 0;
        Matcher daily = DAILY_MATCH.matcher(normalized);
        while (daily.find()) {
            String g2 = daily.group(2);
            double a = parseNum(daily.group(1));
            double b = g2 != null ? parseNum(g2) : a;
            if (Double.isFinite(b) && b > maxDaily) {
                maxDaily = b;
            }
        }
        if (maxDaily == 0) {
            Matcher upTo = UP_TO_DAILY.matcher(normalized);
            if (upTo.find()
                    && DAY_SUPER_CONTRACT.matcher(normalized).find()
                    && !ANNUAL_HINT.matcher(normalized).find()) {
                maxDaily = parseNum(upTo.group(1));
            }
        }
        if (maxDaily >= 650) {
            return new CompBand("senior", "$" + formatInt(maxDaily) + "/day");
        }
        if (maxDaily >= 550) {
            return new CompBand("mid", "$" + formatInt(maxDaily) + "/day");
        }

        List<Double> allAnnual = new ArrayList<>();
        Matcher km = K_NUMS.matcher(normalized);
        while (km.find()) {
            allAnnual.add(Double.parseDouble(km.group(1)) * 1000.0);
        }
        Matcher fm = FULL_NUMS.matcher(normalized);
        while (fm.find()) {
            double n = parseNum(fm.group(1));
            if (n >= 40000 && n <= 500000) {
                allAnnual.add(n);
            }
        }

        if (!allAnnual.isEmpty()) {
            double minAnnual = Collections.min(allAnnual);
            double maxAnnual = Collections.max(allAnnual);
            if (maxAnnual >= 135000 || minAnnual >= 130000) {
                return new CompBand("senior", "up to $" + Math.round(maxAnnual / 1000.0) + "k");
            }
            if (minAnnual >= 112000 || (maxAnnual >= 125000 && minAnnual >= 95000)) {
                return new CompBand("mid", "up to $" + Math.round(maxAnnual / 1000.0) + "k");
            }
            if (maxAnnual <= 115000) {
                return new CompBand("junior", "$" + Math.round(minAnnual / 1000.0) + "k-$" + Math.round(maxAnnual / 1000.0) + "k");
            }
        }

        return new CompBand("unknown", "");
    }

    private static double parseNum(String s) {
        return Double.parseDouble(s.replace(",", ""));
    }

    private static String formatInt(double v) {
        return Long.toString(Math.round(v));
    }
}
