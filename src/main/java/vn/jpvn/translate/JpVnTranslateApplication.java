package vn.jpvn.translate;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class JpVnTranslateApplication {
    public static void main(String[] args) {
        SpringApplication.run(JpVnTranslateApplication.class, args);
    }
}
