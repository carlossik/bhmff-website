@registration @shared @football @p1
Feature: Academy player registration
  Business objective: Applicants can register safely and authorised staff can enrol eligible players once.

  @REG-013 @REG-014 @REG-015 @chromium @webkit @firefox
  Scenario: Applicants review and revise their registration
    Given the synthetic acceptance environment is ready
    When youth, adult and veterans applicants complete their journeys using the selected browser
    Then the review, safeguarding, amendment and photograph assertions pass

  @REG-010 @REG-011 @chromium
  Scenario: Authorised staff share invitations and corrections
    Given the synthetic acceptance environment is ready
    When staff open the Communications composer for registration and correction links
    Then the composer, recipient restrictions and copy assertions pass

  @REG-012
  Scenario: The service records intended outcomes without contacting providers
    Given the synthetic acceptance environment is ready
    When registration outcome dispatch is exercised with mocked providers
    Then the consent, idempotency and provider assertions pass

  @REG-011 @REG-012 @REG-015 @database
  Scenario: Durable registration rules protect Academy and other tenants
    Given the synthetic acceptance environment is ready
    When submissions, review decisions and deliveries are exercised in a rollback-only database transaction
    Then the isolation, eligibility, enrolment and recovery assertions pass

  @communications-parity
  Scenario: Communications keeps all audited live operations
    Given the synthetic acceptance environment is ready
    When the reconciled Communications implementation is checked for production parity
    Then the live routes, permissions and provider contract assertions pass
