export interface AIExtractedProfile {
    name: string;
    headline: string;
    location: string;
    currentCompany: string;
    lastEducation: string;
    about: string;
    lastExperience: {
        title: string;
        company: string;
        duration: string;
        description: string;
    };
    skills: string[];
}
