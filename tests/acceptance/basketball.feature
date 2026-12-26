@chromium @local-basketball @CR-010
Feature: Academy basketball acceptance on disposable Supabase
  Scenario: An assigned official scores and a manager publishes the standings
    Given the synthetic acceptance environment is ready
    When local basketball accounts exercise the competition and scoring workflow
    Then both viewport journeys pass and disabling the pilot retains history
