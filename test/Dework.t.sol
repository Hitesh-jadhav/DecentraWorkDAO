// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.13;

import {Test} from "forge-std/Test.sol";
import {Dework} from "../src/Dework.sol";
import {FreelancerProfile, CreateJobListingInput, JobListing} from "../src/types/DworkTypes.sol";
import "forge-std/console.sol";

contract DworkTest is Test {
    Dework public dework;
    // Named test identities keep assertions and Foundry prank calls readable.
    address initialOwner = makeAddr("owner");

    error Dework_UnauthourizedEmployer(uint256 employerId, address caller);

    function setUp() public {
        dework = new Dework(initialOwner);
    }

    function testOwnerIsInitialized() public view {
        // address Rand = makeAddr("Abc");
        address contractOwner = dework.owner();
        assertEq(initialOwner, contractOwner);
        // assertEq(Rand,contractOwner);
    }

    function testNumberOfRegisteredFreelancers() public view {
        uint256 numberOfRegisteredFreelancer = dework.getNumberOfRegisteredFreelancers();
        assertEq(numberOfRegisteredFreelancer, 0);
    }

    function testRegisterFreelancerProfile() public {
        // Arrange
        string memory name = "Hitesh";
        uint8 experienceYears = 13;
        uint256 hourlyRateWei = 1000;
        uint256 freelancerId = dework.getNumberOfRegisteredFreelancers();
        address freelancerAddr = makeAddr("freelancerAddr");

        // Act
        vm.prank(freelancerAddr);
        dework.registerFreelancerProfile(name, experienceYears, hourlyRateWei);
        FreelancerProfile memory freelancer = dework.getFreelancerProfile(freelancerId);

        // Assert
        assertEq(freelancer.id, freelancerId);
        assertEq(freelancer.hourlyRateWei, hourlyRateWei);
        assertEq(freelancer.experienceYears, experienceYears);
        assertEq(freelancer.isAvailableHire, true);
        assertEq(freelancer.wallet, freelancerAddr);
    }

    function testCreateJobListingRevertsNhenEmployerIsNotRegistered() public {
        address employer = makeAddr("employer");
        uint256 unRegisteredEmployerId = 100;
        CreateJobListingInput memory jobListing = CreateJobListingInput({
            title: "Solidity Developer", description: "Skilled Worker", deadlineTimestamp: 100, fixedPriceInWei: 1000
        });

        console.log("Test contract address:");
        console.logAddress(address(this));

        console.log("Employer address:");
        console.logAddress(employer);

        vm.prank(employer);
        vm.expectRevert(abi.encodeWithSelector(Dework_UnauthourizedEmployer.selector, unRegisteredEmployerId, employer));
        dework.createJobListing(unRegisteredEmployerId, jobListing);
    }

    function testCreateJobListingRevertsNhenEmployerIsRegistered() public {
        address employer = makeAddr("employer");
        console.log(employer);
        console.log(employer.balance);
        vm.deal(employer, 1 ether);
        console.log(employer.balance);

        vm.startPrank(employer);
        dework.registerEmployerProfile("mangesh");

        uint256 registeredEmployerId = dework.getNumberOfRegisteredFreelancers();
        // uint256 unRegisteredEmployerId = 100;
        CreateJobListingInput memory jobListing = CreateJobListingInput({
            title: "Solidity Developer", description: "Skilled Worker", deadlineTimestamp: 100, fixedPriceInWei: 4000
        });

        uint256 contractBeforeBalance = address(dework).balance;

        dework.createJobListing{value: 4000}(registeredEmployerId, jobListing);
        vm.stopPrank();

        uint256 contractAfterBalance = address(dework).balance;
        JobListing[] memory jobList = dework.getJobList(registeredEmployerId);

        assertEq(registeredEmployerId, 0);
        assertEq(contractAfterBalance - contractBeforeBalance, 4000);
        assertEq(employer.balance, 999999999999996000);
        assertEq(jobList[0].title, "Solidity Developer");
        assertEq(jobList[0].id, 0);
        assertEq(jobList[0].description, "Skilled Worker");
        assertEq(jobList[0].fixedPriceInWei, 4000);
    }
}
