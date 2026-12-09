// SPDX-License-Identifier: GPL-3.0

pragma solidity ^0.8.34;

import {FreelancerProfile, EmployerProfile, CreateJobListingInput, JobListing, JobStatus} from "./types/DworkTypes.sol";

contract Dework {
    // The owner receives fees and can replace its own address.
    address public owner;
    uint256 public constant LATE_PENALITY_BPS_PER_DAY = 500; //500/10000 = 5%
    uint256 public constant BPS_DENOMINATOR = 10000; //100%
    uint256 public netOwnerProfit;

    FreelancerProfile[] public freelancerProfiles;
    EmployerProfile[] public employerProfiles;

    // ID to wallet
    mapping(uint256 => address) public freelancerIdToAddress;
    mapping(uint256 => address) public employerIdToAddress;
    mapping(uint256 => uint256) public employerBalance;
    mapping(uint256 => mapping(uint256 => uint256)) public employerJobBalance;
    mapping(uint256 => uint256) public withdrablefunds;
    mapping(address => bool) public isRegisteredFreelancer;
    mapping(address => bool) public isRegisteredEmployer;
    // Wallet to ID
    mapping(address => uint256) public freelancerAddressToId;
    mapping(address => uint256) public employerAddressToId;
    mapping(uint256 => uint256) public connects;
    mapping(uint256 => mapping(uint256 => mapping(uint256 => bool))) public hasApplied;

    event FreelancerProfileRegistered(uint256 freelancerId, address caller);
    event employerProfileRegistered(uint256 employerId, address caller);

    error Dework_IncorrectJobCreationFee(uint256 expectedFee, uint256 actualFee);
    error Dework_JobClosed(uint256 jobId);
    error Dework_UnauthourizedEmployer(uint256 employerId, address caller);
    error Dework_UnauthourizedFreelancer(uint256 freelancerId, address caller);
    error Dework_InvalidJobId(uint256 employerId, uint256 jobId);
    error Dework_NotEnoughBalance(uint256 employerId, uint256 employerBalance);
    error Dework_FreelancerIdMismatch(uint256 expectedFreelancerId, uint256 actualFeelancerId);
    error Dework_JobIsAlreadyPaid(uint256 jobId);
    error Dework_PaymentToFreelancerFailed(address freelancer, uint256 amountSent);
    error Dework_NotAuthourisedOwner();
    error Dwork_withdrawJobAmountFailed(uint256 jobAmount, uint256 totalEmployerBalance);
    error Dwork_jobHasBeenHired(bool expectedHired, bool actualHired);
    error Dwork_InvalidJobStatus();
    error Dework_JobIsOpen();
    error Dework_JobInProgress();
    error Dework_JobIsCompleted();
    error Dwork_jobIsPaidToFreelancer();
    error Dwork_jobHasBeenCompleted();
    error Dework_NotEnoughwithdrablefunds(uint256 employerId, uint256 withdrablefunds);
    error Dework_AlreadyRegisteredAsFreelancer(address user);
    error Dework_AlreadyRegisteredAsEmployer(address user);
    error Dework_NotRegisteredFreelancer(address caller);
    error Dework_JobNotOpen(uint256 jobId);
    error Dework_AlreadyApplied(uint256 freelancerId, uint256 jobId);
    error Dework_InvalidEmployerId(uint256 employerId);
    error Dework_PaymentToOwnerFailed(address owner, uint256 amountToSend);

    constructor(address Owner) {
        owner = Owner;
        netOwnerProfit = 0;
    }

    modifier onlyAuthourizedOwner(address newOwner) {
        if (owner != msg.sender) {
            revert Dework_NotAuthourisedOwner();
        }
        _;
    }

    modifier onlyAuthourizedEmployer(uint256 employerId) {
        // Restrict employer actions to the wallet that owns this profile.
        address employer = employerIdToAddress[employerId];
        if (employer != msg.sender || employer == address(0)) {
            revert Dework_UnauthourizedEmployer(employerId, msg.sender);
        }
        _;
    }

    modifier validateFreelancerId(uint256 freelancerId) {
        if (freelancerId >= getNumberOfRegisteredFreelancers() || freelancerIdToAddress[freelancerId] == address(0)) {
            revert Dework_UnauthourizedFreelancer(freelancerId, msg.sender);
        }
        _;
    }

    modifier validateJobId(uint256 employerId, uint256 jobId) {
        if (jobId >= getNumberOfCreatedJobList(employerId)) {
            revert Dework_InvalidJobId(employerId, jobId);
        }
        _;
    }

    function getNumberOfRegisteredFreelancers() public view returns (uint256) {
        return freelancerProfiles.length;
    }

    function registerFreelancerProfile(string calldata name, uint8 experienceYears, uint256 hourlyRateWei) external {
        // Reject duplicate profiles, then assign the next sequential freelancer ID.
        if (isRegisteredFreelancer[msg.sender]) {
            revert Dework_AlreadyRegisteredAsFreelancer(msg.sender);
        }

        uint256 freelancerId = getNumberOfRegisteredFreelancers();

        FreelancerProfile memory freelancerProfile = FreelancerProfile({
            id: freelancerId,
            namee: name,
            wallet: msg.sender,
            experienceYears: experienceYears,
            isAvailableHire: true,
            hourlyRateWei: hourlyRateWei
        });

        freelancerProfiles.push(freelancerProfile);
        freelancerIdToAddress[freelancerId] = msg.sender;
        freelancerAddressToId[msg.sender] = freelancerId;
        isRegisteredFreelancer[msg.sender] = true;
        emit FreelancerProfileRegistered(freelancerId, msg.sender);
    }

    function getNumberOfRegisteredEmployers() public view returns (uint256) {
        return employerProfiles.length;
    }

    function registerEmployerProfile(string calldata employerName) external {
        if (isRegisteredEmployer[msg.sender]) {
            revert Dework_AlreadyRegisteredAsEmployer(msg.sender);
        }

        uint256 employerId = getNumberOfRegisteredEmployers();
        EmployerProfile memory employerProfile = EmployerProfile({
            id: employerId, name: employerName, isHiring: false, wallet: msg.sender, jobListing: new JobListing[](0)
        });
        employerProfiles.push(employerProfile);
        employerIdToAddress[employerId] = msg.sender;
        employerAddressToId[msg.sender] = employerId;
        isRegisteredEmployer[msg.sender] = true;
        emit employerProfileRegistered(employerId, msg.sender);
    }

    function getFreelancerProfile(uint256 freelancerId) public view returns (FreelancerProfile memory) {
        return freelancerProfiles[freelancerId];
    }

    function _getEmployerProfile(uint256 employerId) internal view returns (EmployerProfile storage) {
        return employerProfiles[employerId];
    }

    function getNumberOfCreatedJobList(uint256 employerId) public view returns (uint256) {
        return employerProfiles[employerId].jobListing.length;
    }

    function createJobListing(uint256 employerId, CreateJobListingInput calldata jobListingInput)
        external
        payable
        onlyAuthourizedEmployer(employerId)
    {
        // Require the exact escrow amount and add the listing to the employer.
        uint256 fixedPriceForJob = jobListingInput.fixedPriceInWei;

        if (msg.value != fixedPriceForJob) {
            revert Dework_IncorrectJobCreationFee(fixedPriceForJob, msg.value);
        }

        // EmployerProfile storage employerProfile = _getEmployerProfile(employerId);
        uint256 jobId = getNumberOfCreatedJobList(employerId);

        JobListing memory newJob = JobListing({
            id: jobId,
            title: jobListingInput.title,
            description: jobListingInput.description,
            deadlineTimestamp: block.timestamp + jobListingInput.deadlineTimestamp,
            fixedPriceInWei: jobListingInput.fixedPriceInWei,
            hiredFreelancerId: 0,
            isPaid: false,
            status: JobStatus.Open,
            applicationLists: new FreelancerProfile[](0)
        });
        employerJobBalance[employerId][jobId] = jobListingInput.fixedPriceInWei;
        employerBalance[employerId] += jobListingInput.fixedPriceInWei;
        // employerProfile.jobListing.push(newJob);
        employerProfiles[employerId].jobListing.push(newJob);
    }

    function _requireJobIsOpen(JobListing memory job) internal pure {
        if (job.status != JobStatus.Open) {
            revert Dwork_InvalidJobStatus();
        }
    }

    function _getJob(uint256 employerId, uint256 jobId) internal view returns (JobListing storage) {
        return employerProfiles[employerId].jobListing[jobId];
    }

    function getJobList(uint256 employerId) external view returns (JobListing[] memory) {
        return employerProfiles[employerId].jobListing;
    }

    function hireFreelancer(uint256 employerId, uint256 freelancerId, uint256 jobId)
        public
        onlyAuthourizedEmployer(employerId)
        validateJobId(employerId, jobId)
        validateFreelancerId(freelancerId)
    {
        JobListing storage job = _getJob(employerId, jobId);
        _requireJobIsOpen(job);
        job.hiredFreelancerId = freelancerId;
        job.status = JobStatus.InProgress;
    }

    function _sendPaymentToFreelancer(address freelancer, uint256 amountToSend) internal {
        (bool success,) = freelancer.call{value: amountToSend}("");
        if (success == false) {
            revert Dework_PaymentToFreelancerFailed(freelancer, amountToSend);
        }
    }

    function _sendPaymentToOwner(uint256 amountToSend) internal {
        (bool success,) = owner.call{value: amountToSend}("");
        if (success == false) {
            revert Dework_PaymentToOwnerFailed(owner, amountToSend);
        }
    }

    function _calculatePayment(uint256 amountToSend, uint256 jobDeadlineTimestamp) internal view returns (uint256) {
        // Apply a 5% daily deduction after the deadline, capped at 100%.
        if (block.timestamp <= jobDeadlineTimestamp) {
            return amountToSend;
        }
        uint256 delayInCompletion = block.timestamp - jobDeadlineTimestamp;

        // Ceil division: rounds up to the next full day instead of truncating
        uint256 delayInDays = (delayInCompletion + 1 days - 1) / 1 days;
        // uint256 delayInDays = (delayInCompletion + 10 seconds - 1) / 10 seconds;

        uint256 deductionBps = delayInDays * LATE_PENALITY_BPS_PER_DAY; //500

        if (deductionBps > BPS_DENOMINATOR) {
            deductionBps = BPS_DENOMINATOR;
        }

        uint256 deductionAmount = (amountToSend * deductionBps) / BPS_DENOMINATOR; //(2000 * 500)/10000 = 100

        return amountToSend - deductionAmount; //2000 - 100 = 19000
    }

    function closeJob(uint256 employerId, uint256 jobId) public onlyAuthourizedEmployer(employerId) {
        JobListing storage job = employerProfiles[employerId].jobListing[jobId];

        if (job.status != JobStatus.Open) {
            revert Dwork_InvalidJobStatus();
        }

        withdrawJobAmount(employerId, jobId);
        job.status = JobStatus.Closed;
    }

    function completeJob(uint256 employerId, uint256 jobId) internal onlyAuthourizedEmployer(employerId) {
        JobListing storage job = employerProfiles[employerId].jobListing[jobId];

        if (job.status != JobStatus.InProgress) {
            revert Dwork_InvalidJobStatus();
        }
        job.status = JobStatus.Completed;
    }

    function cancelledJob(uint256 employerId, uint256 jobId) public onlyAuthourizedEmployer(employerId) {
        JobListing storage job = employerProfiles[employerId].jobListing[jobId];

        if (job.status != JobStatus.InProgress) {
            revert Dwork_InvalidJobStatus();
        }

        withdrawJobAmount(employerId, jobId);
        job.status = JobStatus.Cancelled;
    }

    function releaseEscrowPayment(uint256 employerId, uint256 jobId, uint256 freelancerId)
        public
        onlyAuthourizedEmployer(employerId)
        validateJobId(employerId, jobId)
        validateFreelancerId(freelancerId)
    {
        // Validate the hire, then distribute late-adjusted funds to owner and freelancer.
        JobListing storage job = _getJob(employerId, jobId);
        uint256 amountToSend = job.fixedPriceInWei;
        // uint256 amountToSend = employerJobBalance[employerId][jobId];

        if (employerBalance[employerId] < amountToSend) {
            revert Dework_NotEnoughBalance(employerId, employerBalance[employerId]);
        }

        if (job.status != JobStatus.InProgress) {
            revert Dwork_InvalidJobStatus();
        }

        if (freelancerId != job.hiredFreelancerId) {
            revert Dework_FreelancerIdMismatch(job.hiredFreelancerId, freelancerId);
        }

        if (job.isPaid == true) {
            revert Dework_JobIsAlreadyPaid(job.id);
        }

        job.isPaid = true;
        employerBalance[employerId] -= amountToSend;
        uint256 paymentAmountBeforeDistribution = _calculatePayment(amountToSend, job.deadlineTimestamp);
        employerBalance[employerId] += (amountToSend - paymentAmountBeforeDistribution);
        withdrablefunds[employerId] += (amountToSend - paymentAmountBeforeDistribution);
        employerJobBalance[employerId][jobId] = (amountToSend - paymentAmountBeforeDistribution);
        netOwnerProfit = (paymentAmountBeforeDistribution * 10) / 100;
        _sendPaymentToOwner(netOwnerProfit);
        uint256 paymentAmountAfterDistribution = paymentAmountBeforeDistribution - netOwnerProfit;
        _sendPaymentToFreelancer(freelancerIdToAddress[freelancerId], paymentAmountAfterDistribution);
        completeJob(employerId, jobId);
    }

    function modifyOwner(address newOwner) external onlyAuthourizedOwner(newOwner) {
        owner = newOwner;
    }

    function withdrawAmount(uint256 employerId, uint256 withdrawalAmount) external onlyAuthourizedEmployer(employerId) {
        if (withdrablefunds[employerId] < withdrawalAmount) {
            revert Dework_NotEnoughwithdrablefunds(employerId, withdrablefunds[employerId]);
        }
        // if (employerBalance[employerId] < withdrawalAmount) {
        //     revert Dework_NotEnoughBalance(employerId, employerBalance[employerId]);
        // }
        withdrablefunds[employerId] -= withdrawalAmount;
        (bool success,) = employerIdToAddress[employerId].call{value: withdrawalAmount}("");
        //TODO: Change it with revert statement
        require(success, "Transfer failed to employer");
    }

    function withdrawJobAmount(uint256 employerId, uint256 jobId) internal onlyAuthourizedEmployer(employerId) {
        JobListing storage job = employerProfiles[employerId].jobListing[jobId];

        uint256 amount = employerJobBalance[employerId][jobId];

        if (amount > employerBalance[employerId]) {
            revert Dework_NotEnoughBalance(employerId, employerBalance[employerId]);
        }

        if (job.isPaid == true) {
            revert Dwork_jobIsPaidToFreelancer();
        }

        employerBalance[employerId] -= amount;
        employerJobBalance[employerId][jobId] = 0;

        (bool success,) = employerIdToAddress[employerId].call{value: amount}("");

        if (!success) {
            revert Dwork_withdrawJobAmountFailed(amount, employerBalance[employerId]);
        }
        job.isPaid = true;
    }

    function getStatusOfJob(uint256 employerId, uint256 jobId) external view returns (JobStatus) {
        return employerProfiles[employerId].jobListing[jobId].status;
    }

    function getConnects(uint256 freelancerId, uint256 connect) external returns (uint256) {
        connects[freelancerId] += connect;
        return connects[freelancerId];
    }

    function applyForJob(uint256 employerId, uint256 jobId) external {
        // Validate both identities and prevent a freelancer from applying twice.
        // 1. Validate employer exists
        if (employerId >= getNumberOfRegisteredEmployers() || employerIdToAddress[employerId] == address(0)) {
            revert Dework_InvalidEmployerId(employerId);
        }

        // 2. Validate job exists
        if (jobId >= getNumberOfCreatedJobList(employerId)) {
            revert Dework_InvalidJobId(employerId, jobId);
        }

        // 3. Validate freelancer registration
        if (!isRegisteredFreelancer[msg.sender]) {
            revert Dework_NotRegisteredFreelancer(msg.sender);
        }

        uint256 freelancerId = freelancerAddressToId[msg.sender];
        JobListing storage job = _getJob(employerId, jobId);

        if (job.status != JobStatus.Open) {
            revert Dework_JobNotOpen(jobId);
        }

        // 6. Prevent duplicate applications
        if (hasApplied[employerId][jobId][freelancerId]) {
            revert Dework_AlreadyApplied(freelancerId, jobId);
        }

        job.applicationLists.push(freelancerProfiles[freelancerId]);

        // 8. Mark freelancer as applied
        hasApplied[employerId][jobId][freelancerId] = true;
    }
}
