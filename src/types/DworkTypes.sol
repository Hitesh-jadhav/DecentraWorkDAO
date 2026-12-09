// SPDX-License-Identifier: GPL-3.0
pragma solidity 0.8.34;

// Represents a freelancer's public profile and stored hourly rate.
struct FreelancerProfile {
    uint256 id;
    string namee;
    address wallet;
    uint8 experienceYears;
    bool isAvailableHire;
    uint256 hourlyRateWei;
}

struct EmployerProfile {
    // Stores the employer's wallet and all listings created by them.
    uint256 id;
    string name;
    address wallet;
    bool isHiring;
    JobListing[] jobListing;
}

struct CreateJobListingInput {
    // Frontend form fields are combined into this escrow listing request.
    string title;
    string description;
    uint256 deadlineTimestamp;
    uint256 fixedPriceInWei;
}

enum JobStatus {
    Open,
    InProgress,
    Completed,
    Closed,
    Cancelled
}

struct JobListing {
    // Tracks funding, hiring, applications, and the listing lifecycle.
    uint256 id;
    string title;
    string description;
    uint256 deadlineTimestamp;
    uint256 fixedPriceInWei;
    uint256 hiredFreelancerId;
    bool isPaid;
    JobStatus status;
    FreelancerProfile[] applicationLists;
}
