package com.theuns.optionchain.web;

import com.theuns.optionchain.web.problem.ApiException;
import com.theuns.optionchain.web.problem.ProblemType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** TEST ONLY (src/test): endpoints that trigger each error path. Under the permitted auth path. */
@RestController
@RequestMapping("/api/v1/auth/test-only")
class TestOnlyController {

  record EchoRequest(@NotBlank @Email String email) {}

  record EchoResponse(String email) {}

  @PostMapping("/echo")
  EchoResponse echo(@Valid @RequestBody EchoRequest request) {
    return new EchoResponse(request.email());
  }

  @GetMapping("/boom")
  EchoResponse boom() {
    throw new IllegalStateException("internal detail password=leak-me");
  }

  @GetMapping("/api-exception")
  EchoResponse apiException() {
    throw new ApiException(ProblemType.TOKEN_INVALID, "Link invalid or expired.");
  }
}
