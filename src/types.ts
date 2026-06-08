export interface AIExtractedProfile {
    name: string;
    emails: string[];
    phoneNumbers: string[];
    dateOfBirth: string;
    nationalities: string[];
    countriesOfResidence: string[];
}

export interface PartialExtractedProfile {
    name?: string;
    emails?: string[];
    phoneNumbers?: string[];
    dateOfBirth?: string;
    nationalities?: string[];
    countriesOfResidence?: string[];
}
