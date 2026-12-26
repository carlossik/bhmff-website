@finance-database @shared
Feature: Private club collection controls
  Background:
    Given a disposable Finance database with synthetic authorised staff

  @FIN-003 @FIN-004
  Scenario: A second reviewer approves a verified destination and can suspend it
    When the Finance acceptance fixture exercises destination review
    Then independent review, tenant protection and immutable history hold

  @FIN-005 @FIN-006 @FIN-010
  Scenario: A replacement request preserves a partial balance and invalidates the old private link
    When the Finance acceptance fixture rotates a private request
    Then stale links, revoked readers and a changed balance cannot bypass review

  @FIN-008
  Scenario: Preparing a private reminder has no financial or delivery side effects
    When staff read an existing payment request repeatedly
    Then the database records zero writes to messages, payments and Finance
