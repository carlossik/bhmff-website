export const registrationCorrectionFields = {
    firstName: 'First name',
    surname: 'Surname',
    dateOfBirth: 'Date of birth',
    emergencyPhone: 'Primary emergency contact telephone',
} as const

export type RegistrationCorrectionField = keyof typeof registrationCorrectionFields
