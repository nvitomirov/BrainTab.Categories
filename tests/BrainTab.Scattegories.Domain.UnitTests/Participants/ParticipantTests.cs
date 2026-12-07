using BrainTab.Scattegories.Domain.Participants;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Scattegories.Domain.UnitTests.Participants;

public class ParticipantTests
{
    [Test]
    public void Create_RequiresOnlyANickname()
    {
        var participant = Participant.Create("Ana");

        participant.Nickname.Should().Be("Ana");
        participant.AvatarKey.Should().BeNull();
        participant.Id.Should().NotBeEmpty();
    }

    [Test]
    public void Create_AllowsTwoParticipantsToChooseTheSameNicknameAndAvatar()
    {
        var first = Participant.Create("Ana", "fox");
        var second = Participant.Create("Ana", "fox");

        second.Id.Should().NotBe(first.Id);
        second.Nickname.Should().Be(first.Nickname);
        second.AvatarKey.Should().Be("fox");
    }

    [TestCase(null)]
    [TestCase("")]
    [TestCase(" ")]
    public void Create_RejectsAMissingNickname(string? nickname)
    {
        Action createParticipant = () => Participant.Create(nickname!);

        createParticipant.Should().Throw<ArgumentException>()
            .WithParameterName("nickname");
    }
}
