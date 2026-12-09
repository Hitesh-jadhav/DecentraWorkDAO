// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.13;

import {Test} from "forge-std/Test.sol";
import {Dework} from "../src/Dework.sol";
import {FreelancerProfile, CreateJobListingInput, JobListing} from "../src/types/DworkTypes.sol";
import "forge-std/console.sol";

contract ReleaseEscrowPayment is Test {
    Dework public dework;
    // Shared identities and IDs are reused across every escrow scenario.
    address employer = makeAddr("employer");
    address freelancer = makeAddr("freelancer");
    address initialOwner = makeAddr("owner");

    uint256 constant EMPLOYER_ID_UNDER_TEST = 0;
    uint256 constant FREELANCER_ID_UNDER_TEST = 0;
    uint256 constant JOB_ID_UNDER_TEST = 0;
    uint256 constant LATE_PENALITY_BPS_PER_DAY = 500;
    uint256 public BPS_DENOMINATOR = 10000;

    function _hireFreelancer() internal {
        vm.prank(employer);
        dework.hireFreelancer(EMPLOYER_ID_UNDER_TEST, FREELANCER_ID_UNDER_TEST, JOB_ID_UNDER_TEST);
    }

    function _createJobListing() internal {
        CreateJobListingInput memory jobListing = CreateJobListingInput({
            title: "Solidity Developer", description: "Skilled Worker", deadlineTimestamp: 3600, fixedPriceInWei: 1000
        });
        vm.deal(employer, 2 ether);
        vm.prank(employer);
        console.log("employer Balance before");
        console.log(employer.balance);
        dework.createJobListing{value: 1000}(EMPLOYER_ID_UNDER_TEST, jobListing);
        console.log("employer Balance After");
        console.log(employer.balance);
    }

    function _registerFreelancer() internal {
        string memory name = "Kshitij";
        uint8 experienceYears = 20;
        uint256 hourlyRateWei = 1000;

        vm.prank(freelancer);
        dework.registerFreelancerProfile(name, experienceYears, hourlyRateWei);
    }

    function _registerEmployer() internal {
        vm.prank(employer);
        dework.registerEmployerProfile("Raju");
    }

    function setUp() public {
        // Arrange profiles, a funded escrow listing, and a hired freelancer.
        dework = new Dework(initialOwner);
        _registerFreelancer();
        _registerEmployer();
        _createJobListing();
        _hireFreelancer();
    }

    function test_releaseOfEscrowPaymentToFreelancerWhenWorkIsSubmittedOnTime() public {
        uint256 freelancerBeforeBalance = freelancer.balance;
        // console.log(freelancerBeforeBalance);
        // console.log(address(this).balance);

        vm.prank(employer);
        dework.releaseEscrowPayment(EMPLOYER_ID_UNDER_TEST, FREELANCER_ID_UNDER_TEST, JOB_ID_UNDER_TEST);

        uint256 freelancerAfterBalance = freelancer.balance;
        // console.log(freelancerAfterBalance);
        // console.log(initialOwner.balance);
        JobListing[] memory jobList = dework.getJobList(EMPLOYER_ID_UNDER_TEST);
        assertEq(
            freelancerAfterBalance - freelancerBeforeBalance, (jobList[JOB_ID_UNDER_TEST].fixedPriceInWei * 90) / 100
        );
        assertEq(initialOwner.balance, (jobList[JOB_ID_UNDER_TEST].fixedPriceInWei * 10) / 100);
    }

    function test_releaseOfEscrowPaymentToFreelancerWhenWorkIsSubmittedOnAfterDeadline() public {
        uint256 freelancerBeforeBalance = freelancer.balance;
        console.log("freelancer before bal");
        console.log(freelancerBeforeBalance);

        JobListing[] memory jobList = dework.getJobList(EMPLOYER_ID_UNDER_TEST);
        uint256 jobDeadline = jobList[JOB_ID_UNDER_TEST].deadlineTimestamp;
        uint256 delayInCompletion = 1 days;
        uint256 delayInDays = (delayInCompletion + 1 days - 1) / 1 days;
        vm.warp(jobDeadline + delayInCompletion);

        vm.prank(employer);
        dework.releaseEscrowPayment(EMPLOYER_ID_UNDER_TEST, FREELANCER_ID_UNDER_TEST, JOB_ID_UNDER_TEST);

        uint256 freelancerAfterBalance = freelancer.balance;
        console.log("freelancer After bal");
        console.log(freelancerAfterBalance);
        console.log("owner After bal");
        console.log(initialOwner.balance);
        console.log("contract After bal");
        console.log(address(dework).balance);

        uint256 amountToPay = jobList[JOB_ID_UNDER_TEST].fixedPriceInWei;
        uint256 deductionBps = delayInDays * LATE_PENALITY_BPS_PER_DAY;
        uint256 expectedPay = amountToPay - (amountToPay * deductionBps) / BPS_DENOMINATOR;
        assertEq(freelancerAfterBalance - freelancerBeforeBalance, (expectedPay * 90) / 100);
    }
}
