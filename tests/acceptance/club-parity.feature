@chromium
Feature: Club management parity
  @FCFS-08 @FCFS-07
  Scenario: FCFS-08 Staff submit and independently review manual claims
    Given the synthetic acceptance environment is ready
    When staff select a team, refine recipients and review cash claims
    Then the scoped club workflow completes without external delivery

  @FCFS-01 @FCFS-03 @FCFS-04
  Scenario: FCFS-04 Staff manage team access, responses and attendance
    Given the synthetic acceptance environment is ready
    When staff schedule recurring training and reconcile availability with attendance
    Then the scoped club workflow completes without external delivery

  @FCFS-01 @club-setup
  Scenario: FCFS-01 Onboard a club and link existing teams to a new season
    Given the synthetic acceptance environment is ready
    When a club administrator reviews setup and links four teams
    Then the scoped club workflow completes without external delivery
