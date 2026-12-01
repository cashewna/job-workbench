package dev.khong.workbench.domain;

import java.util.Map;

/** Lookup registry mirroring jd-intel.json (bySeekId / byWfaId / byLiId). */
public record JdIntelRegistry(
        Map<String, JdIntel> bySeekId,
        Map<String, JdIntel> byWfaId,
        Map<String, JdIntel> byLiId
) {
    public static final JdIntelRegistry EMPTY = new JdIntelRegistry(Map.of(), Map.of(), Map.of());
}
