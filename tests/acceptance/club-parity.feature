@chromium
Feature: Club management parity
  @FCFS-08 @FCFS-07
  Scenario: FCFS-08 Staff submit and independently review manual claims
    Given the synthetic acceptance environment is ready
    When staff select a team, refine recipients and review cash claims
    Then the scoped club workflow completes without external delivery
