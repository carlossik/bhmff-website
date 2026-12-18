@shared @CR-007 @database @local-squad-import
Feature: Reviewed Squad CSV import
  Scenario: A failed Squad CSV import leaves the squad intact
    Given the synthetic acceptance environment is ready
    When staff review a synthetic squad CSV
    Then an authorised import is atomic and rejects unverified guardian records
