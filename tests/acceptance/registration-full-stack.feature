@registration @shared @football @p1 @local-api @REG-013 @REG-014 @REG-015
Feature: Youth registration on local services
  @REG-013 @REG-014 @REG-015
  Scenario: An authorised guardian submits and staff enrol the same player
    Given a synthetic Academy invitation and authenticated guardian
    When the guardian records player details and attaches a private photograph
    And the guardian records contact, medical and media choices
    And the guardian saves a review edit and cancels another
    And the guardian signs the declaration and submits
    Then the verified submission can be claimed and held without sending
    And staff can review, approve and find exactly one enrolment
    And only authorised staff can retrieve its photograph
    And the submission and approval have outcome records with delivery held
