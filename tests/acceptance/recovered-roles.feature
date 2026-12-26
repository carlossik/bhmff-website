@REC-006 @chromium
Feature: Synthetic staff session controls and module boundaries
  Scenario Outline: REC-006 <workspace> administrator controls
    Given the synthetic acceptance environment is ready
    When I inspect the local "<workspace>" administrator header and entitlements
    Then the expected staff modules are allowed and platform tools are denied
    And Logout calls the session handler once without uncaught browser errors

    Examples:
      | workspace |
      | club      |
      | organiser |
