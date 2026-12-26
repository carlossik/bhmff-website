@shared @CR-007 @local-squad-import
Feature: Prepare and import a Squad roster
  @CR-007
  Scenario: Staff prepare and review a roster using Excel and the online assistant
    Given the synthetic acceptance environment is ready
    When staff use the template and online assistant to prepare and confirm a roster
    Then the workbook and import browser assertions pass

  @CR-007 @database
  Scenario: The club imports eligible players without partial records
    Given the synthetic acceptance environment is ready
    When staff review a synthetic squad CSV
    Then authorised imports preserve sibling links and identifier values and reject invalid batches atomically
