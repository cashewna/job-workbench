package dev.khong.workbench.springboot;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.ImportRuntimeHints;

@SpringBootApplication
@EnableConfigurationProperties(WorkbenchProperties.class)
@ImportRuntimeHints(WorkbenchRuntimeHints.class)
public class SpringWorkbenchApplication {
    public static void main(String[] args) {
        SpringApplication.run(SpringWorkbenchApplication.class, args);
    }
}
