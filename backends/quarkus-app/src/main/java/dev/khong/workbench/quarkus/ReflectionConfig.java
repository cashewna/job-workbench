package dev.khong.workbench.quarkus;

import dev.khong.workbench.domain.CatalogCounts;
import dev.khong.workbench.domain.CatalogJob;
import dev.khong.workbench.domain.EffortReport;
import dev.khong.workbench.domain.EffortRow;
import dev.khong.workbench.domain.JdIntel;
import dev.khong.workbench.domain.JobInput;
import dev.khong.workbench.domain.JobLink;
import dev.khong.workbench.domain.JsonLdLookupResult;
import dev.khong.workbench.domain.NormalizedUrl;
import dev.khong.workbench.domain.ScoredJob;
import dev.khong.workbench.domain.SeekJobMetadata;
import dev.khong.workbench.domain.TrackerMatch;
import io.quarkus.runtime.annotations.RegisterForReflection;

@RegisterForReflection(targets = {
        CatalogCounts.class,
        CatalogJob.class,
        EffortReport.class,
        EffortRow.class,
        JdIntel.class,
        JobInput.class,
        JobLink.class,
        JsonLdLookupResult.class,
        NormalizedUrl.class,
        ScoredJob.class,
        SeekJobMetadata.class,
        TrackerMatch.class
})
public class ReflectionConfig {
}
